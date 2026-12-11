import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { calendarStore } from '../server/storage/sqlite/store.mjs'
import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const start = '2026-12-09T11:00:00.000Z'

test('rolled-back changes do not advance the calendar revision', async t => {
  const { dir } = await temporaryCalendar(t)
  const store = calendarStore({ dbFile: join(dir, 'calendar.sqlite') })
  try {
    const before = await store.revision()
    await assert.rejects(store.write(records => {
      records.setCounter('event', 1)
      throw new Error('Abort write')
    }), /Abort write/)
    assert.equal(await store.revision(), before)
    await store.write(records => records.setCounter('event', 1))
    assert.notEqual(await store.revision(), before)
  } finally {
    await store.close()
  }
})

test('opening a foreign or unsupported database leaves its contents intact', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  for (const version of [0, 2, 4]) {
    const db = new DatabaseSync(dbFile)
    try {
      if (version) db.exec(`PRAGMA application_id = 0x43414c31; PRAGMA user_version = ${version}`)
      else db.exec("CREATE TABLE sample(note TEXT); INSERT INTO sample VALUES ('keep me')")
    } finally {
      db.close()
    }
    const before = await readFile(dbFile)
    const getStore = calendarStore({ dbFile })
    try {
      await assert.rejects(getStore(), version ? /Unsupported Calendar database version/ : /another database/)
    } finally {
      await getStore.close()
    }
    assert.deepEqual(await readFile(dbFile), before)
  }
})

test('simultaneous first opens share an empty calendar and ignore neighboring JSON snapshots', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const snapshots = ['events.json', 'tags.json']
  for (const name of snapshots) await writeFile(join(dir, name), 'archived snapshot')
  const first = open(dbFile)
  const second = open(dbFile)
  const [events, tags] = await Promise.all([first('GET', '/api/events'), second('GET', '/api/tags')])
  assert.deepEqual(events, [])
  assert.deepEqual(tags, [])
  const item = await first('POST', '/api/events', { title: 'First event', start })
  const tag = await second('POST', '/api/tags', { name: 'First tag' })
  assert.equal(item.id, 1)
  assert.equal(tag.id, 't1')
  assert.equal((await second('GET', '/api/events/1')).title, item.title)
  assert.equal((await first('GET', '/api/tags/t1')).name, tag.name)
  await Promise.all([first.close(), second.close()])
  for (const name of snapshots) assert.equal(await readFile(join(dir, name), 'utf8'), 'archived snapshot')
  assert.deepEqual((await readdir(dir)).sort(), ['calendar.sqlite', ...snapshots])
})

test('the same store handle can retry initialization after a failed open', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const getStore = calendarStore({ dbFile })
  const db = new DatabaseSync(dbFile)
  try {
    db.exec('CREATE TABLE staging (value TEXT)')
    await assert.rejects(getStore(), /another database/)
    db.exec('DROP TABLE staging')
    const store = await getStore()
    assert.deepEqual(store.listEvents(), [])
    assert.equal(store.counter('event'), 0)
  } finally {
    db.close()
    await getStore.close()
  }
})

test('legacy SQLite notes use LF and retain other text, workflow, missing fields and issued IDs across restarts', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const pages = [
    { id: 'z', markdown: '  # 자료\r\n\r* one  \n* two\r\n' },
    { id: 'a', markdown: '**Now** building\r\n\r' },
    { id: 'm', markdown: '  | A\u0000B 📅 |\r\n' },
  ]
  const lfPages = [
    { id: 'z', markdown: '  # 자료\n\n* one  \n* two\n' },
    { id: 'a', markdown: '**Now** building\n\n' },
    { id: 'm', markdown: '  | A\u0000B 📅 |\n' },
  ]
  const steps = pages.map(({ id }, i) => ({ id, state: ['todo', 'wip', 'done'][i], stateName: ['Plan', 'Build', 'Ship'][i] }))
  const tagId = 'Engineering / 제품'
  const tagNotes = '\r\n# Notes 📅\n\rA\u0000B\udfff  \r\n'
  const lfTagNotes = '\n# Notes 📅\n\nA\u0000B\udfff  \n'
  const tag = { id: tagId, name: 'Engineering', isGroup: true, modifiedAt: 410, descriptionMarkdown: tagNotes }
  const child = {
    id: 3, title: 'Worker', start: '2026-12-09T20:00:00+09:00', end: null, createdAt: start,
    modifiedAt: 430, tagIds: [tagId], parentId: 19, steps, currentPageId: 'a', descriptionPages: pages,
  }
  await writeCalendarDatabase(dbFile, {
    items: [child, { id: 19, title: 'Unscheduled parent', end: null }],
    tags: [tag], eventCounter: 101, tagCounter: 98,
  })
  const client = open(dbFile)
  const detail = await client('GET', '/api/events/3')
  assert.deepEqual(detail, { ...child, descriptionPages: lfPages, state: 'wip', stateName: 'Build' })
  const { descriptionPages, ...rest } = detail
  const range = new URLSearchParams({ start: '2026-12-09T10:00:00Z', end: '2026-12-09T12:00:00Z' })
  assert.deepEqual(await client('GET', '/api/events?' + range), [{ ...rest, descriptionPreview: 'Now building' }])
  const [parent, selected] = await client('POST', '/api/events/details', { ids: [19, 3] }, 200)
  assert.equal(Object.hasOwn(parent, 'start'), false)
  assert.equal(parent.end, null)
  assert.deepEqual(selected.descriptionPages, descriptionPages)
  const [listedTag] = await client('GET', '/api/tags')
  assert.equal(Object.hasOwn(listedTag, 'descriptionMarkdown'), false)
  const tagPath = '/api/tags/' + encodeURIComponent(tagId)
  const tagDetail = await client('GET', tagPath)
  assert.equal(tagDetail.descriptionMarkdown, lfTagNotes)
  assert.equal(tagDetail.modifiedAt, 410)
  assert.deepEqual(await client('PATCH', tagPath, { descriptionMarkdown: lfTagNotes, expectedModifiedAt: 410 }), tagDetail)
  assert.deepEqual(await client('PATCH', '/api/events/3', { descriptionPages: lfPages, expectedModifiedAt: 430 }), detail)
  const changed = await client('PATCH', '/api/events/3', { title: 'Saved in SQLite', expectedModifiedAt: 430 })
  await client('DELETE', tagPath + '?expectedModifiedAt=410')
  await client.close()

  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete')
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  } finally {
    db.close()
  }
  const restarted = open(dbFile)
  const item = await restarted('GET', '/api/events/3')
  assert.equal(item.title, changed.title)
  assert.deepEqual(item.tagIds, [])
  assert.ok(item.modifiedAt > changed.modifiedAt)
  assert.deepEqual(item.descriptionPages, lfPages)
  assert.deepEqual(await restarted('GET', '/api/tags'), [])
  assert.equal((await restarted('POST', '/api/events', { title: 'Next', start })).id, 102)
  assert.equal((await restarted('POST', '/api/tags', { name: 'Next tag' })).id, 't99')
})

test('creating and replacing event and tag notes stores LF and ignores line-ending-only changes', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const client = open()
  const pages = markdown => [{ id: 'notes', markdown }]
  const mixed = '  First  \r\nsecond\rthird\n'
  const lf = '  First  \nsecond\nthird\n'
  const event = await client('POST', '/api/events', { title: 'Event', start, descriptionPages: pages(mixed) })
  const tag = await client('POST', '/api/tags', { name: 'Tag', descriptionMarkdown: mixed })
  assert.deepEqual(event.descriptionPages, pages(lf))
  assert.equal(tag.descriptionMarkdown, lf)

  const db = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true })
  try {
    function checkStored(expected) {
      assert.equal(db.prepare('SELECT markdown FROM event_pages WHERE event_id=?').get(event.id).markdown, expected)
      assert.equal(db.prepare('SELECT description_markdown FROM tags WHERE id=?').get(tag.id).description_markdown, expected)
    }
    checkStored(lf)
    const patchEvent = markdown => client('PATCH', '/api/events/' + event.id, {
      descriptionPages: pages(markdown), expectedModifiedAt: event.modifiedAt,
    })
    const patchTag = descriptionMarkdown => client('PATCH', '/api/tags/' + tag.id, {
      descriptionMarkdown, expectedModifiedAt: tag.modifiedAt,
    })
    assert.deepEqual(await patchEvent(mixed), event)
    assert.deepEqual(await patchTag(mixed), tag)

    const revised = 'Updated\r\n\r' + mixed
    const expected = 'Updated\n\n' + lf
    const saved = await patchEvent(revised)
    const savedTag = await patchTag(revised)
    assert.deepEqual(saved.descriptionPages, pages(expected))
    assert.equal(savedTag.descriptionMarkdown, expected)
    assert.ok(saved.modifiedAt > event.modifiedAt)
    assert.ok(savedTag.modifiedAt > tag.modifiedAt)
    checkStored(expected)
  } finally {
    db.close()
  }
})

test('page edits use offsets in the original CRLF guard and store the edited text with LF', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const client = open()
  const before = '📅\r\nold\r\nlast\r\n'
  const event = await client('POST', '/api/events', {
    title: 'Plan', start, descriptionPages: [{ id: 'notes', markdown: '📅\nold\nlast\n' }],
  })
  const offset = before.indexOf('old')
  const after = { start: offset, end: offset + 3, text: 'new\r\nmiddle\rmore' }
  const saved = await client('PATCH', '/api/events/' + event.id, {
    expectedModifiedAt: event.modifiedAt, pageEdits: { changes: [{ id: 'notes', before, after }] },
  })
  const expected = '📅\nnew\nmiddle\nmore\nlast\n'
  assert.deepEqual(saved.descriptionPages, [{ id: 'notes', markdown: expected }])
  assert.ok(saved.modifiedAt > event.modifiedAt)
  assert.equal((await client('GET', '/api/events'))[0].descriptionPreview, '📅 new middle more last')
  const db = new DatabaseSync(join(dir, 'calendar.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT markdown FROM event_pages WHERE event_id=?').get(event.id).markdown, expected)
  } finally {
    db.close()
  }
})
