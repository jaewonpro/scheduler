import { dirname, join } from 'node:path'

import { ApiError, readJsonChanges, readJsonFile, withWriteLock, writeRecords } from './storage.mjs'
import { readTags } from './tags.mjs'

const fields = new Set([
  'title', 'start', 'end', 'color',
  'parentId', 'state', 'stateName', 'tagIds', 'descriptionPages',
])
const patchFields = new Set([...fields, 'cycleState', 'groupMove'])
const batchFields = new Set(['action', 'ids', 'entries'])
const moveFields = new Set(['id', 'start', 'end', 'originalStart', 'originalEnd'])
const copyFields = new Set([...fields, 'id', 'createdAt'])
const states = ['todo', 'wip', 'done', 'dead']

function itemId(value) {
  if (typeof value === 'string' && /^[1-9]\d*$/.test(value)) value = Number(value)
  return Number.isSafeInteger(value) && value > 0 ? value : null
}

function nextId(lastIssuedId) {
  if (lastIssuedId >= Number.MAX_SAFE_INTEGER) throw new ApiError(409, 'There are no more item IDs available.')
  return lastIssuedId + 1
}

function validDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(value)
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value
}

function validInstant(value) {
  return typeof value === 'string'
    && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && validDay(value.slice(0, 10))
    && Number.isFinite(Date.parse(value))
}

function normalizeDates(start, end) {
  if (!validInstant(start) || !validInstant(end)) {
    throw new ApiError(400, 'Start and end must be timestamps with an explicit UTC offset.')
  }
  if (Date.parse(start) >= Date.parse(end)) throw new ApiError(400, 'The end must be after the start.')
  return { start: new Date(start).toISOString(), end: new Date(end).toISOString() }
}

function normalizeEvent(input) {
  if (typeof input.title !== 'string' || !input.title.trim()) throw new ApiError(400, 'A name is required.')
  const dates = normalizeDates(input.start, input.end)
  if (input.color !== undefined && typeof input.color !== 'string') throw new ApiError(400, 'Color must be text.')
  const { state = 'todo', stateName = '', tagIds = [], descriptionPages = [] } = input
  const parentId = itemId(input.parentId)
  if (input.parentId != null && parentId === null) throw new ApiError(400, 'Invalid parent identifier.')
  if (!states.includes(state)) throw new ApiError(400, 'Choose todo, wip, done, or dead.')
  if (typeof stateName !== 'string') throw new ApiError(400, 'The state name must be text.')
  if (!Array.isArray(tagIds) || tagIds.some(id => typeof id !== 'string' || !id) || new Set(tagIds).size !== tagIds.length) {
    throw new ApiError(400, 'Choose each tag once.')
  }
  if (!Array.isArray(descriptionPages) || descriptionPages.some(page => !page || typeof page.id !== 'string' || !page.id
    || typeof page.markdown !== 'string') || new Set(descriptionPages.map(page => page.id)).size !== descriptionPages.length) {
    throw new ApiError(400, 'Each description page needs a unique identifier and Markdown text.')
  }
  return {
    id: input.id, title: input.title, createdAt: input.createdAt, parentId, state, stateName: stateName.trim(),
    ...dates,
    color: input.color,
    tagIds, descriptionPages: descriptionPages.map(({ id, markdown }) => ({ id, markdown })),
  }
}

function rangeFilter(params) {
  const start = params.get('start')
  const end = params.get('end')
  if ((start !== null && !validInstant(start)) || (end !== null && !validInstant(end))) {
    throw new ApiError(400, 'Invalid date range.')
  }
  const from = start ? Date.parse(start) : -Infinity
  const to = end ? Date.parse(end) : Infinity
  if (from >= to) throw new ApiError(400, 'Invalid date range.')
  return event => Date.parse(event.end) > from && Date.parse(event.start) < to
}

async function applyPatch(item, changes, tagsFile) {
  if ('cycleState' in changes) {
    if (changes.cycleState !== true || Object.keys(changes).length !== 1) {
      throw new ApiError(400, 'To cycle the state, send cycleState: true on its own.')
    }
    const state = states[(states.indexOf(item.state) + 1) % states.length]
    return normalizeEvent({ ...item, state })
  }

  const { groupMove, ...values } = changes
  if ('groupMove' in changes) {
    if (!groupMove || typeof groupMove.from !== 'string' || typeof groupMove.to !== 'string'
      || Object.keys(groupMove).length !== 2 || 'tagIds' in values) {
      throw new ApiError(400, 'Specify a source and destination group for the move.')
    }
    const groups = (await readTags(tagsFile)).filter(tag => tag.isGroup)
    if (![groupMove.from, groupMove.to].every(id => groups.some(tag => tag.id === id))) {
      throw new ApiError(400, 'The source and destination must both be group tags.')
    }
    if (!item.tagIds.includes(groupMove.from)) throw new ApiError(409, 'The item no longer belongs to the source group.')
    values.tagIds = [...new Set(item.tagIds.map(id => id === groupMove.from ? groupMove.to : id))]
  }
  return normalizeEvent({ ...item, ...values })
}

async function checkReferences(items, events, tagsFile) {
  if (items.some(item => item.parentId !== null)) {
    const parents = new Map(events.map(event => [event.id, event.parentId]))
    for (const item of items) parents.set(item.id, item.parentId)
    const checked = new Set()
    for (const item of items) {
      let id = item.id
      const visited = new Set()
      while (id !== null && !checked.has(id)) {
        if (visited.has(id)) throw new ApiError(400, 'An item cannot be its own ancestor.')
        if (!parents.has(id)) throw new ApiError(400, 'The selected parent does not exist.')
        visited.add(id)
        id = parents.get(id)
      }
      for (const ancestor of visited) checked.add(ancestor)
    }
  }
  if (items.some(item => item.tagIds.length)) {
    const tags = await readTags(tagsFile)
    const ids = new Set(tags.map(tag => tag.id))
    if (items.some(item => item.tagIds.some(id => !ids.has(id)))) throw new ApiError(400, 'A selected tag does not exist.')
  }
}

function checkBatchIds(ids) {
  if (ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw new ApiError(400, 'Choose distinct positive integer item IDs.')
  }
}

async function applyBatch(store, request, tagsFile) {
  const { action, ids, entries } = request
  if (!['move', 'copy', 'delete'].includes(action) || Object.keys(request).length !== 2) {
    throw new ApiError(400, 'Choose one batch action and its items.')
  }
  const existing = new Map(store.items.map(item => [item.id, item]))
  if (action === 'delete') {
    if (!Array.isArray(ids) || !ids.length) throw new ApiError(400, 'Choose items to delete.')
    checkBatchIds(ids)
    if (ids.some(id => !existing.has(id))) throw new ApiError(404, 'A selected item no longer exists.')
    const selected = new Set(ids)
    if (store.items.some(item => selected.has(item.parentId) && !selected.has(item.id))) {
      throw new ApiError(409, 'Include or reassign the children of the selected items before deleting.')
    }
    store.items = store.items.filter(item => !selected.has(item.id))
    return []
  }

  const supported = action === 'move' ? moveFields : copyFields
  if (!Array.isArray(entries) || !entries.length || entries.some(entry => !entry || typeof entry !== 'object'
    || Array.isArray(entry) || Object.keys(entry).some(key => !supported.has(key)))) {
    throw new ApiError(400, 'Provide item entries with supported fields.')
  }
  checkBatchIds(entries.map(entry => entry.id))
  if (action === 'move') {
    const moved = entries.map(entry => {
      const item = existing.get(entry.id)
      if (!item) throw new ApiError(404, 'A selected item no longer exists.')
      const original = normalizeDates(entry.originalStart, entry.originalEnd)
      if (Date.parse(item.start) !== Date.parse(original.start) || Date.parse(item.end) !== Date.parse(original.end)) {
        throw new ApiError(409, 'A selected item has moved. Select it again to use its current dates.')
      }
      return { ...item, ...normalizeDates(entry.start, entry.end) }
    })
    for (const item of moved) existing.set(item.id, item)
    store.items = Array.from(existing.values())
    return moved
  }

  const newIds = new Map()
  let lastId = store.lastIssuedId
  for (const entry of entries) {
    lastId = nextId(lastId)
    newIds.set(entry.id, lastId)
  }
  const createdAt = new Date().toISOString()
  const copies = entries.map(entry => {
    const parent = itemId(entry.parentId)
    if (parent !== null && !newIds.has(parent) && !existing.has(parent)) {
      throw new ApiError(400, 'The selected parent does not exist.')
    }
    return normalizeEvent({ ...entry, id: newIds.get(entry.id), createdAt, parentId: newIds.get(parent) ?? entry.parentId })
  })
  await checkReferences(copies, store.items, tagsFile)
  store.items = store.items.concat(copies)
  store.lastIssuedId = lastId
  return copies
}

function migrateEvents(events, lastIssuedId) {
  const ids = new Map()
  for (const event of events) {
    const id = itemId(event.id)
    const key = String(event.id)
    if (ids.has(key)) throw new Error('Duplicate item ID in the old event file.')
    ids.set(key, id)
    if (id !== null) lastIssuedId = Math.max(lastIssuedId, id)
  }
  for (const [key, id] of ids) {
    if (id === null) {
      lastIssuedId = nextId(lastIssuedId)
      ids.set(key, lastIssuedId)
    }
  }

  // Legacy date-only values denoted local midnight with an exclusive end.
  const midnight = day => new Date(day + 'T00:00:00').toISOString()
  const items = events.map(event => {
    const parentId = event.parentId == null ? null : ids.get(String(event.parentId))
    if (parentId === undefined) throw new Error('An old item refers to a missing parent.')
    return normalizeEvent({
      ...event, id: ids.get(String(event.id)), parentId, createdAt: event.createdAt ?? null,
      start: validDay(event.start) ? midnight(event.start) : event.start,
      end: validDay(event.end) ? midnight(event.end) : event.end,
    })
  })
  return { lastIssuedId, items }
}

function hasRoomAssignments(store) {
  return store.items.some(item => 'resourceId' in item || 'resourceIds' in item)
}

export function createEventsHandler({ dataFile, seedEvents, tagsFile = join(dirname(dataFile), 'tags.json') }) {
  async function readStore() {
    const store = await readJsonFile(dataFile)
    if (Array.isArray(store)) return store
    if (!store || !Array.isArray(store.items) || !Number.isSafeInteger(store.lastIssuedId) || store.lastIssuedId < 0
      || store.items.some(item => !Number.isSafeInteger(item.id) || item.id < 1 || item.id > store.lastIssuedId)) {
      throw new Error('Invalid item storage or ID counter.')
    }
    return store
  }

  // Re-read under the lock so migration cannot overwrite a concurrent edit.
  async function readOrSeed(persist = true) {
    let store
    try {
      store = await readStore()
      if (Array.isArray(store)) {
        // The old server seeded IDs 1–16, then issued UUIDs. Some seeds may have been deleted.
        store = migrateEvents(store, 16)
      } else if (hasRoomAssignments(store)) {
        for (const item of store.items) {
          delete item.resourceId
          delete item.resourceIds
        }
      } else {
        return store
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      const createdAt = new Date().toISOString()
      store = migrateEvents(seedEvents().map(event => ({ ...event, createdAt })), 0)
    }
    if (persist) await writeRecords(dataFile, store)
    return store
  }

  async function readItems() {
    try {
      const store = await readStore()
      if (!Array.isArray(store) && !hasRoomAssignments(store)) return store.items
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    return (await withWriteLock(dataFile, readOrSeed)).items
  }

  return async function handleEvents(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      const url = new URL(req.url, 'http://localhost')
      const match = /^\/api\/events(?:\/([^/]+))?\/?$/.exec(url.pathname)
      if (!match) throw new ApiError(404, 'Unknown API endpoint.')
      const batch = match[1] === 'batch'
      const id = itemId(match[1])
      if (match[1] && !batch && id === null) throw new ApiError(404, 'Event not found.')
      const method = req.method
      const allowed = batch ? ['POST'] : id ? ['PATCH', 'DELETE'] : ['GET', 'POST']
      if (!allowed.includes(method)) {
        res.setHeader('Allow', allowed.join(', '))
        throw new ApiError(405, 'Method not allowed.')
      }
      if (method === 'GET') {
        const matches = rangeFilter(url.searchParams)
        const events = await readItems()
        res.end(JSON.stringify(events.filter(matches)))
        return
      }

      const supported = batch ? batchFields : method === 'PATCH' ? patchFields : fields
      const changes = method === 'DELETE' ? null : await readJsonChanges(req, supported)
      const result = await withWriteLock(dataFile, async () => {
        const store = await readOrSeed(false)
        const events = store.items
        let event
        if (batch) {
          event = { items: await applyBatch(store, changes, tagsFile) }
        } else if (method === 'POST') {
          event = normalizeEvent({ ...changes, id: nextId(store.lastIssuedId), createdAt: new Date().toISOString() })
          await checkReferences([event], events, tagsFile)
          store.lastIssuedId = event.id
          events.push(event)
        } else {
          const index = events.findIndex(item => item.id === id)
          if (index < 0) throw new ApiError(404, 'Event not found.')
          if (method === 'DELETE') {
            if (events.some(item => item.parentId === id)) throw new ApiError(409, 'Reassign this item’s children before deleting it.')
            events.splice(index, 1)
          } else {
            event = await applyPatch(events[index], changes, tagsFile)
            await checkReferences([event], events, tagsFile)
            events[index] = event
          }
        }
        await writeRecords(dataFile, store)
        return event
      })
      res.statusCode = batch && changes.action !== 'copy' ? 200 : { POST: 201, PATCH: 200, DELETE: 204 }[method]
      res.end(JSON.stringify(result))
    } catch (error) {
      if (!(error instanceof ApiError)) console.error('Event storage error:', error)
      res.statusCode = error instanceof ApiError ? error.status : 500
      res.end(JSON.stringify({ error: error instanceof ApiError ? error.message : 'Could not access the event storage.' }))
    }
  }
}
