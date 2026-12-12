import { normalizeLineEndings } from '../../items/descriptions/line-endings.mjs'
import { descriptionPreview } from '../../items/descriptions/preview.mjs'
import { modifiedAtOf, nextModifiedAt } from '../../items/versioning.mjs'
import { workflowFor } from '../../items/events/workflow.mjs'

export function createSchema(db) {
  db.exec(`
    CREATE TABLE events (
      id INTEGER NOT NULL UNIQUE CHECK (id > 0),
      title TEXT NOT NULL,
      start TEXT, end TEXT, start_ms INTEGER, end_ms INTEGER,
      parent_id INTEGER REFERENCES events(id) DEFERRABLE INITIALLY DEFERRED,
      created_at TEXT, modified_at INTEGER NOT NULL CHECK (modified_at >= 0),
      color TEXT, current_page_id TEXT NOT NULL,
      field_mask INTEGER NOT NULL, extra_fields TEXT,
      FOREIGN KEY (id, current_page_id) REFERENCES event_pages(event_id, page_id)
        DEFERRABLE INITIALLY DEFERRED
    ) STRICT;
    CREATE INDEX events_start ON events(start_ms);
    CREATE INDEX events_end ON events(end_ms);
    CREATE INDEX events_parent ON events(parent_id);
    CREATE TABLE event_pages (
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      page_id TEXT NOT NULL, position INTEGER NOT NULL,
      state TEXT NOT NULL CHECK (state IN ('todo', 'wip', 'done', 'dead')),
      state_name TEXT NOT NULL, preview_text TEXT NOT NULL, markdown TEXT NOT NULL,
      PRIMARY KEY (event_id, page_id), UNIQUE (event_id, position)
    ) STRICT;
    CREATE TABLE tags (
      id TEXT NOT NULL PRIMARY KEY, name TEXT NOT NULL, description_markdown TEXT NOT NULL,
      priority INTEGER NOT NULL, color TEXT NOT NULL, is_group INTEGER NOT NULL,
      modified_at INTEGER NOT NULL CHECK (modified_at >= 0), extra_fields TEXT
    ) STRICT;
    CREATE TABLE event_tags (
      event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      tag_id TEXT NOT NULL, position INTEGER NOT NULL,
      PRIMARY KEY (event_id, tag_id), UNIQUE (event_id, position)
    ) STRICT;
    CREATE INDEX event_tags_by_tag ON event_tags(tag_id, event_id);
    CREATE TABLE counters (kind TEXT PRIMARY KEY, value INTEGER NOT NULL CHECK (value >= 0)) STRICT;
    INSERT INTO counters VALUES ('event', 0), ('tag', 0);
    CREATE TABLE creation_receipts (
      kind TEXT NOT NULL REFERENCES counters(kind), key TEXT NOT NULL,
      receipt TEXT NOT NULL, PRIMARY KEY (kind, key)
    ) STRICT;
  `)
}

// node:sqlite reads TEXT through a NUL-terminated UTF-8 string. Escape only text
// that cannot round-trip through that interface, including lone UTF-16 surrogates.
const escapePrefix = '\u001e'
function encode(value) {
  if (value == null) return null
  return value.includes('\0') || value.startsWith(escapePrefix) || !value.isWellFormed()
    ? escapePrefix + JSON.stringify(value)
    : value
}
function decode(value) {
  return value?.startsWith(escapePrefix) ? JSON.parse(value.slice(1)) : value
}

// Some historical API records omit these properties entirely. Preserve the distinction
// between a missing property and an explicit null while keeping their SQL columns nullable.
const optionalFields = ['start', 'end', 'parentId', 'createdAt', 'color', 'tagIds']
const eventFields = new Set([...optionalFields, 'id', 'title', 'modifiedAt', 'steps', 'currentPageId',
  'descriptionPages', 'state', 'stateName'])
const tagFields = new Set(['id', 'name', 'priority', 'color', 'isGroup', 'modifiedAt', 'descriptionMarkdown'])
function extraFields(item, known) {
  const extra = Object.entries(item).filter(([key]) => !known.has(key))
  return extra.length ? JSON.stringify(Object.fromEntries(extra)) : null
}
function fieldMask(item) {
  return optionalFields.reduce((mask, name, i) => item[name] === undefined ? mask : mask | (1 << i), 0)
}
const datesMask = fieldMask({ start: null, end: null })
const parentMask = fieldMask({ parentId: null })

function instant(date) {
  const value = date == null ? NaN : Date.parse(date)
  return Number.isFinite(value) ? value : null
}
function sameOrder(left, right) {
  return left.length === right.length && left.every((value, i) => value === right[i])
}

export class CalendarRecords {
  #statements = new Map()
  constructor(db) {
    this.db = db
  }

  #sql(query) {
    let statement = this.#statements.get(query)
    if (!statement) {
      statement = this.db.prepare(query)
      this.#statements.set(query, statement)
    }
    return statement
  }

  dataVersion() {
    return this.#sql('PRAGMA data_version').get().data_version
  }
  totalChanges() {
    return this.#sql('SELECT total_changes() AS count').get().count
  }

  #events({ ids, from, to, overlap, excludedTagIds } = {}, details = false) {
    const clauses = []
    const values = []
    if (ids !== undefined) {
      clauses.push('e.id IN (SELECT value FROM json_each(?))')
      values.push(JSON.stringify([...ids]))
    }
    if (from !== undefined || to !== undefined) {
      from ??= -Infinity
      to ??= Infinity
      if (overlap) {
        // Starts in the window, continues into it, or has only a legacy due date.
        clauses.push(`((e.start_ms >= ? AND e.start_ms < ?)
          OR (e.start_ms < ? AND e.end_ms > ?)
          OR (e.start_ms IS NULL AND e.end_ms >= ? AND e.end_ms < ?))`)
        values.push(from, to, from, from, from, to)
      } else {
        clauses.push('((e.end_ms > ? AND e.end_ms < ?) OR (e.start_ms > ? AND e.start_ms < ?) OR (e.start_ms < ? AND e.end_ms > ?))')
        values.push(from, to, from, to, from, to)
      }
    }
    const exclusions = [...(excludedTagIds ?? [])]
    if (exclusions.length) {
      // Historical stores may refer to a missing tag. Only catalogued tags count toward the filter.
      const assigned = 'SELECT 1 FROM event_tags et JOIN tags t ON t.id = et.tag_id WHERE et.event_id = e.id'
      clauses.push(`(EXISTS (${assigned} AND et.tag_id NOT IN (SELECT value FROM json_each(?)))
        OR (? AND NOT EXISTS (${assigned})))`)
      values.push(JSON.stringify(exclusions.map(encode)), Number(!exclusions.includes('')))
    }
    const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
    const rows = this.#sql(`SELECT e.id, e.title, e.start, e.end, e.parent_id AS parentId,
      e.created_at AS createdAt, e.modified_at AS modifiedAt, e.color, e.field_mask AS mask, e.extra_fields AS extra,
      e.current_page_id AS currentPageId, current.state, current.state_name AS stateName
      ${details ? '' : ', current.preview_text AS descriptionPreview'}
      FROM events e JOIN event_pages current ON current.event_id = e.id AND current.page_id = e.current_page_id
      ${where} ORDER BY e.rowid`).all(...values)
    if (!rows.length) return []
    const items = new Map()
    for (const row of rows) {
      const { mask, extra, ...fields } = row
      const item = extra ? { ...JSON.parse(extra), ...fields } : fields
      item.title = decode(item.title)
      item.createdAt = decode(item.createdAt)
      item.color = decode(item.color)
      item.currentPageId = decode(item.currentPageId)
      item.stateName = decode(item.stateName)
      item.tagIds = []
      item.steps = []
      if (details) item.descriptionPages = []
      else item.descriptionPreview = decode(item.descriptionPreview)
      optionalFields.forEach((name, i) => {
        if (!(mask & (1 << i))) delete item[name]
      })
      items.set(item.id, item)
    }
    const selection = clauses.length ? 'WHERE event_id IN (SELECT value FROM json_each(?))' : ''
    const args = clauses.length ? [JSON.stringify([...items.keys()])] : []
    const pages = this.#sql(`SELECT event_id, page_id, state, state_name ${details ? ', markdown' : ''}
      FROM event_pages ${selection} ORDER BY event_id, position`).all(...args)
    for (const page of pages) {
      const item = items.get(page.event_id)
      const id = decode(page.page_id)
      item.steps.push({ id, state: page.state, stateName: decode(page.state_name) })
      if (details) item.descriptionPages.push({ id, markdown: normalizeLineEndings(decode(page.markdown)) })
    }
    for (const link of this.#sql(`SELECT event_id, tag_id FROM event_tags ${selection} ORDER BY event_id, position`).all(...args)) {
      items.get(link.event_id).tagIds.push(decode(link.tag_id))
    }
    return [...items.values()]
  }

  listEvents(options) {
    return this.#events(options)
  }
  getEventSummary(id) {
    return this.listEvents({ ids: [id] })[0] ?? null
  }
  getEvents(ids) {
    const ordered = [...ids]
    const events = new Map(this.#events({ ids: ordered }, true).map(item => [item.id, item]))
    return ordered.flatMap(id => events.has(id) ? [events.get(id)] : [])
  }
  getEvent(id) {
    return this.#events({ ids: [id] }, true)[0] ?? null
  }
  eventExists(id) {
    return !!this.#sql('SELECT 1 FROM events WHERE id = ?').get(id)
  }

  relations(ids, withChildren = false) {
    const args = []
    let where = ''
    if (ids !== undefined) {
      where = 'WHERE e.id IN (SELECT value FROM json_each(?))'
      args.push(JSON.stringify([...ids]))
      if (withChildren) {
        where += ' OR e.parent_id IN (SELECT value FROM json_each(?))'
        args.push(args[0])
      }
    }
    const rows = this.#sql(`SELECT e.id, e.parent_id AS parentId, e.start, e.end,
      e.modified_at AS modifiedAt, et.tag_id AS tagId
      FROM events e LEFT JOIN event_tags et ON et.event_id = e.id ${where}
      ORDER BY e.rowid, et.position`).all(...args)
    const results = new Map()
    for (const { tagId, ...row } of rows) {
      if (!results.has(row.id)) results.set(row.id, { ...row, tagIds: [] })
      if (tagId !== null) results.get(row.id).tagIds.push(decode(tagId))
    }
    return [...results.values()]
  }

  putEvent(item, previous) {
    const { steps, currentPageId, descriptionPages } = workflowFor(item)
    if (previous === undefined && this.eventExists(item.id)) previous = this.getEvent(item.id)
    this.#sql(`INSERT INTO events (id,title,start,end,start_ms,end_ms,parent_id,created_at,modified_at,
      color,current_page_id,field_mask,extra_fields) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET title=excluded.title, start=excluded.start, end=excluded.end,
      start_ms=excluded.start_ms, end_ms=excluded.end_ms, parent_id=excluded.parent_id, created_at=excluded.created_at,
      modified_at=excluded.modified_at, color=excluded.color, current_page_id=excluded.current_page_id,
      field_mask=excluded.field_mask, extra_fields=excluded.extra_fields`).run(
      item.id, encode(item.title), item.start ?? null, item.end ?? null, instant(item.start), instant(item.end),
      item.parentId ?? null, encode(item.createdAt), modifiedAtOf(item), encode(item.color), encode(currentPageId),
      fieldMask(item), extraFields(item, eventFields))
    const oldPages = previous?.descriptionPages ?? []
    const oldSteps = previous?.steps ?? []
    const oldById = new Map(oldPages.map((page, i) => [page.id, { page, step: oldSteps[i] }]))
    const stepIds = steps.map(step => step.id)
    const reordered = oldPages.length > 0 && !sameOrder(oldPages.map(page => page.id), stepIds)
    if (reordered) {
      const remaining = new Set(stepIds)
      for (const old of oldPages) {
        if (!remaining.has(old.id)) this.#sql('DELETE FROM event_pages WHERE event_id=? AND page_id=?').run(item.id, encode(old.id))
      }
      // Vacate all old positions to allow swaps under the UNIQUE constraint.
      this.#sql('UPDATE event_pages SET position=-position-1 WHERE event_id=?').run(item.id)
    }
    for (const [position, step] of steps.entries()) {
      const page = descriptionPages[position]
      if (page?.id !== step.id) throw new Error('Event page and step IDs must match in order.')
      const old = oldById.get(step.id)
      if (!old) {
        this.#sql(`INSERT INTO event_pages (event_id,page_id,position,state,state_name,preview_text,markdown)
          VALUES (?,?,?,?,?,?,?)`).run(item.id, encode(step.id), position, step.state, encode(step.stateName),
          encode(descriptionPreview([page])), encode(page.markdown))
      } else {
        if (reordered || old.step.state !== step.state || old.step.stateName !== step.stateName) {
          this.#sql('UPDATE event_pages SET position=?,state=?,state_name=? WHERE event_id=? AND page_id=?')
            .run(position, step.state, encode(step.stateName), item.id, encode(step.id))
        }
        if (old.page.markdown !== page.markdown) {
          this.#sql('UPDATE event_pages SET preview_text=?,markdown=? WHERE event_id=? AND page_id=?')
            .run(encode(descriptionPreview([page])), encode(page.markdown), item.id, encode(step.id))
        }
      }
    }
    if (!sameOrder(previous?.tagIds ?? [], item.tagIds ?? [])) this.#replaceLinks(item.id, item.tagIds ?? [])
  }

  #replaceLinks(id, tagIds) {
    this.#sql('DELETE FROM event_tags WHERE event_id=?').run(id)
    const insert = this.#sql('INSERT INTO event_tags (event_id,tag_id,position) VALUES (?,?,?)')
    tagIds.forEach((tagId, position) => insert.run(id, encode(tagId), position))
  }
  setEventDates(id, start, end, modifiedAt) {
    this.#sql('UPDATE events SET start=?,end=?,start_ms=?,end_ms=?,modified_at=?,field_mask=field_mask | ? WHERE id=?')
      .run(start, end, instant(start), instant(end), modifiedAt, datesMask, id)
  }
  setParent(id, parentId, modifiedAt) {
    this.#sql('UPDATE events SET parent_id=?,modified_at=?,field_mask=field_mask | ? WHERE id=?')
      .run(parentId, modifiedAt, parentMask, id)
  }
  deleteEvent(id) {
    this.#sql('DELETE FROM events WHERE id=?').run(id)
  }

  #tags(ids, details) {
    const args = ids === undefined ? [] : [JSON.stringify([...ids].map(encode))]
    const where = args.length ? 'WHERE id IN (SELECT value FROM json_each(?))' : ''
    return this.#sql(`SELECT id,name,priority,color,is_group,modified_at
      ${details ? ',description_markdown,extra_fields' : ''} FROM tags ${where} ORDER BY rowid`).all(...args).map(row => {
      const tag = {
        ...(row.extra_fields && JSON.parse(row.extra_fields)),
        id: decode(row.id), name: decode(row.name), priority: row.priority, color: row.color,
        isGroup: !!row.is_group, modifiedAt: row.modified_at,
      }
      if (details) tag.descriptionMarkdown = normalizeLineEndings(decode(row.description_markdown))
      return tag
    })
  }
  getTag(id) {
    return this.#tags([id], true)[0] ?? null
  }
  listTags(ids) {
    return this.#tags(ids, false)
  }
  tagExists(id) {
    return !!this.#sql('SELECT 1 FROM tags WHERE id=?').get(encode(id))
  }
  putTag(tag) {
    this.#sql(`INSERT INTO tags (id,name,description_markdown,priority,color,is_group,modified_at,extra_fields)
      VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,
      description_markdown=excluded.description_markdown,priority=excluded.priority,color=excluded.color,
      is_group=excluded.is_group,modified_at=excluded.modified_at,extra_fields=excluded.extra_fields`).run(
      encode(tag.id), encode(tag.name), encode(tag.descriptionMarkdown ?? ''), tag.priority ?? 0,
      tag.color ?? '#14b8a6', Number(tag.isGroup ?? false), modifiedAtOf(tag), extraFields(tag, tagFields))
  }
  groupPromotionConflict(tagId) {
    return this.#sql(`SELECT et.event_id FROM event_tags et WHERE et.tag_id=?
      AND EXISTS (SELECT 1 FROM event_tags other JOIN tags t ON t.id=other.tag_id
        WHERE other.event_id=et.event_id AND t.is_group=1) LIMIT 1`).get(encode(tagId))?.event_id
  }
  removeTagFromEvents(tagId) {
    const key = encode(tagId)
    const rows = this.#sql(`SELECT e.id,e.modified_at AS modifiedAt FROM events e
      JOIN event_tags et ON et.event_id=e.id WHERE et.tag_id=?`).all(key)
    const update = this.#sql('UPDATE events SET modified_at=? WHERE id=?')
    for (const row of rows) update.run(nextModifiedAt(row), row.id)
    this.#sql('DELETE FROM event_tags WHERE tag_id=?').run(key)
  }
  deleteTag(id) {
    this.#sql('DELETE FROM tags WHERE id=?').run(encode(id))
  }

  counter(kind) {
    return this.#sql('SELECT value FROM counters WHERE kind=?').get(kind).value
  }
  setCounter(kind, value) {
    this.#sql('UPDATE counters SET value=? WHERE kind=?').run(value, kind)
  }
  receipt(kind, key) {
    const row = this.#sql('SELECT receipt FROM creation_receipts WHERE kind=? AND key=?').get(kind, encode(key))
    return row ? JSON.parse(row.receipt) : null
  }
  saveReceipt(kind, key, receipt) {
    this.#sql('INSERT INTO creation_receipts (kind,key,receipt) VALUES (?,?,?)').run(kind, encode(key), JSON.stringify(receipt))
  }
}
