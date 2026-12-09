import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { createEventsHandler } from '../server/events.mjs'
import { apiMiddleware } from '../server/server.mjs'
import { seedEvents } from '../server/seed.mjs'
import { shiftedEntries } from '../src/calendar-clipboard.js'

const schedule = { start: '2026-12-01T09:00:00Z', end: '2026-12-01T10:00:00Z' }

async function dataFileFor(t) {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-item-ids-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'events.json')
}

function client(dataFile, seed = () => []) {
  return handlerClient(createEventsHandler({ dataFile, seedEvents: seed }))
}

function handlerClient(handle) {
  return async (method, path = '/api/events', body) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    Object.assign(req, { url: path, method, socket: {}, headers: { host: 'localhost', 'content-type': 'application/json' } })
    const res = {
      statusCode: 200,
      setHeader() {},
      end(content) { this.body = content ? JSON.parse(content) : undefined },
    }
    await handle(req, res)
    return res
  }
}

test('deleting an assigned group cleans every item in the configured store and preserves the other tags and IDs', async t => {
  const file = join(dirname(await dataFileFor(t)), 'custom-calendar.json')
  await writeFile(file, JSON.stringify({ lastIssuedId: 12, items: [] }))
  const request = handlerClient(apiMiddleware(file))
  const { body: group } = await request('POST', '/api/tags', { name: 'Project', isGroup: true })
  const { body: keep } = await request('POST', '/api/tags', { name: 'Review' })
  const a = await createTestItem(request, 'Parent', { tagIds: [group.id, keep.id] })
  const b = await createTestItem(request, 'Child', { parentId: a.id, tagIds: [group.id] })
  const c = await createTestItem(request, 'Other', { tagIds: [keep.id] })
  const path = '/api/tags/' + group.id
  assert.equal((await request('DELETE', path)).statusCode, 204)
  assert.deepEqual((await request('GET', '/api/tags')).body, [keep])
  const expected = [{ ...a, tagIds: [keep.id] }, { ...b, tagIds: [] }, c]
  assert.deepEqual((await request('GET')).body, expected)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { lastIssuedId: c.id, items: expected })
  assert.equal((await request('DELETE', path)).statusCode, 404)
  assert.equal((await request('PATCH', '/api/events/' + a.id, { tagIds: [group.id] })).statusCode, 400)
})

test('deleting a tag handles legacy items and concurrent tag assignment', async t => {
  const file = await dataFileFor(t)
  const request = handlerClient(apiMiddleware(file))
  const { body: old } = await request('POST', '/api/tags', { name: 'Archived' })
  const { body: race } = await request('POST', '/api/tags', { name: 'Meeting' })
  const legacy = { id: 'old-id', title: 'Legacy', ...schedule, tagIds: [old.id] }
  await writeFile(file, JSON.stringify([legacy]))
  assert.equal((await request('DELETE', '/api/tags/' + old.id)).statusCode, 204)
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), [{ ...legacy, tagIds: [] }])
  const [migrated] = (await request('GET')).body
  const [patch, deletion] = await Promise.all([
    request('PATCH', '/api/events/' + migrated.id, { tagIds: [race.id] }),
    request('DELETE', '/api/tags/' + race.id),
  ])
  assert.ok([200, 400].includes(patch.statusCode))
  assert.equal(deletion.statusCode, 204)
  assert.deepEqual((await request('GET')).body[0].tagIds, [])
})

test('migration retains numeric IDs, reserves deleted seed IDs and rewrites parent references', async t => {
  const dataFile = await dataFileFor(t)
  const formerParentId = '4909a71a-300b-478e-8748-863303061976'
  const formerChildId = '71f505db-54be-4409-ad91-42e0ad57dda3'
  const legacy = [
    { id: formerChildId, title: 'Child', parentId: formerParentId },
    { id: '2', title: 'Seed item' },
    { id: formerParentId, title: 'Parent', parentId: '2' },
  ].map(record => ({ ...schedule, createdAt: null, ...record }))
  await writeFile(dataFile, JSON.stringify(legacy))

  const request = client(dataFile, seedEvents)
  const migrated = await request('GET')
  assert.equal(migrated.statusCode, 200)
  const [child, seed, parent] = migrated.body
  assert.equal(seed.id, 2)
  assert.equal(parent.parentId, seed.id)
  assert.equal(child.parentId, parent.id)
  const latestSeedId = Math.max(...seedEvents().map(record => record.id))
  for (const item of [parent, child]) {
    assert.ok(Number.isSafeInteger(item.id) && item.id > latestSeedId)
    assert.equal(item.stateName, '')
  }
  assert.notEqual(parent.id, child.id)
  const restarted = client(dataFile, seedEvents)
  assert.deepEqual((await restarted('GET')).body, migrated.body)
  const update = await restarted('PATCH', '/api/events/' + child.id, { parentId: String(seed.id) })
  assert.equal(update.statusCode, 200)
  assert.equal(update.body.parentId, seed.id)
})

test('concurrent creates allocate consecutive IDs and deletion survives restart', async t => {
  const dataFile = await dataFileFor(t)
  const servers = [client(dataFile), client(dataFile)]
  const count = 6
  const responses = await Promise.all(Array.from({ length: count }, (_, index) =>
    servers[index % servers.length]('POST', '/api/events', { ...schedule, title: 'Item ' + index })))
  for (const res of responses) assert.equal(res.statusCode, 201)
  const ids = responses.map(res => res.body.id).sort((a, b) => a - b)
  assert.ok(Number.isSafeInteger(ids[0]) && ids[0] > 0)
  assert.deepEqual(ids, Array.from({ length: count }, (_, index) => ids[0] + index))

  for (const id of ids) {
    const deleted = await servers[0]('DELETE', '/api/events/' + id)
    assert.equal(deleted.statusCode, 204)
  }
  const restarted = client(dataFile)
  assert.deepEqual((await restarted('GET')).body, [])
  const next = await restarted('POST', '/api/events', { ...schedule, title: 'Next' })
  assert.equal(next.statusCode, 201)
  assert.equal(next.body.id, ids.at(-1) + 1)
})

test('state names are optional, trim whitespace, and survive unrelated updates', async t => {
  const dataFile = await dataFileFor(t)
  const request = client(dataFile)
  const item = await request('POST', '/api/events', { ...schedule, title: 'Compile', state: 'wip' })
  assert.equal(item.statusCode, 201)
  assert.equal(item.body.stateName, '')
  const path = '/api/events/' + item.body.id
  const renamed = await request('PATCH', path, { stateName: '  compiling  ' })
  assert.equal(renamed.statusCode, 200)
  assert.equal(renamed.body.stateName, 'compiling')
  assert.equal(renamed.body.state, 'wip')
  const moved = await request('PATCH', path, { end: '2026-12-01T12:00:00Z' })
  assert.equal(moved.body.stateName, 'compiling')
  const invalid = await request('PATCH', path, { stateName: 5 })
  assert.equal(invalid.statusCode, 400)
  assert.equal((await request('GET')).body[0].stateName, 'compiling')
  assert.equal((await request('PATCH', path, { stateName: '' })).body.stateName, '')
})

test('state clicks cycle the saved state and preserve the custom name across concurrent requests', async t => {
  const dataFile = await dataFileFor(t)
  const request = client(dataFile)
  const { body: item } = await request('POST', '/api/events', {
    ...schedule, title: 'Review', stateName: 'Editorial', descriptionPages: [{ id: 'notes', markdown: '**Draft**' }],
  })
  const path = '/api/events/' + item.id
  for (const state of ['wip', 'done', 'dead', 'todo']) {
    const response = await request('PATCH', path, { cycleState: true })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body, { ...item, state })
  }

  const responses = await Promise.all([request, client(dataFile)].map(send => send('PATCH', path, { cycleState: true })))
  assert.deepEqual(responses.map(response => response.body.state).sort(), ['done', 'wip'])
  assert.equal((await request('PATCH', path, { cycleState: true, state: 'dead' })).statusCode, 400)
  assert.deepEqual((await request('GET')).body, [{ ...item, state: 'done' }])
})

test('moving between groups replaces only the source tag and saves the dates atomically', async t => {
  const dataFile = await dataFileFor(t)
  const tags = ['alpha', 'beta', 'gamma', 'ordinary'].map(id => ({
    id, name: id, priority: 0, color: '#aabbcc', descriptionMarkdown: '',
    isGroup: id !== 'ordinary', visibleIn: { month: true, week: true, day: true },
  }))
  await writeFile(join(dirname(dataFile), 'tags.json'), JSON.stringify(tags))
  const request = client(dataFile)
  const { body: item } = await request('POST', '/api/events', {
    ...schedule, title: 'Double booking', tagIds: ['ordinary', 'alpha', 'gamma'],
  })
  const path = '/api/events/' + item.id
  const dates = { start: '2026-12-02T09:00:00.000Z', end: '2026-12-02T10:00:00.000Z' }
  const moved = await request('PATCH', path, { ...dates, groupMove: { from: 'alpha', to: 'beta' } })
  assert.equal(moved.statusCode, 200)
  assert.deepEqual([...moved.body.tagIds].sort(), ['beta', 'gamma', 'ordinary'])
  assert.equal(moved.body.start, dates.start)
  assert.equal(moved.body.end, dates.end)

  const alreadyAssigned = await request('PATCH', path, { ...dates, groupMove: { from: 'beta', to: 'gamma' } })
  assert.equal(alreadyAssigned.statusCode, 200)
  assert.deepEqual([...alreadyAssigned.body.tagIds].sort(), ['gamma', 'ordinary'])

  const ambiguous = await request('PATCH', path, { ...schedule, groupMove: { from: 'gamma', to: 'alpha' }, tagIds: [] })
  assert.equal(ambiguous.statusCode, 400)
  assert.deepEqual((await request('GET')).body, [alreadyAssigned.body])

  for (const groupMove of [
    { from: 'beta', to: 'alpha' },      // Another edit already removed the source.
    { from: 'ordinary', to: 'alpha' }, // A normal tag cannot act as a lane.
    { from: 'gamma', to: 'ordinary' },
    { from: 'gamma', to: 'missing' },
  ]) {
    const rejected = await request('PATCH', path, { ...schedule, groupMove })
    assert.ok([400, 409].includes(rejected.statusCode), JSON.stringify(rejected))
    assert.deepEqual((await request('GET')).body, [alreadyAssigned.body])
  }
})

test('reading the old store removes room assignments on disk and preserves items and the ID counter', async t => {
  const dataFile = await dataFileFor(t)
  const request = client(dataFile)
  const { body: parent } = await request('POST', '/api/events', { ...schedule, title: 'Planning' })
  const { body: child } = await request('POST', '/api/events', {
    ...schedule, title: 'Meeting', parentId: parent.id, descriptionPages: [{ id: 'p1', markdown: 'Agenda' }],
  })
  const expected = { lastIssuedId: 20, items: [parent, child] }
  const legacyItems = [{ ...parent, resourceId: 1 }, { ...child, resourceIds: ['2', '3'] }]
  await writeFile(dataFile, JSON.stringify({ ...expected, items: legacyItems }))

  const response = await client(dataFile)('GET')
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body, expected.items)
  assert.deepEqual(JSON.parse(await readFile(dataFile, 'utf8')), expected)
  assert.ok(seedEvents().every(item => !('resourceId' in item) && !('resourceIds' in item)))
})

const batchPath = '/api/events/batch'

async function createTestItem(request, title, fields = {}) {
  const res = await request('POST', '/api/events', { ...schedule, title, ...fields })
  assert.equal(res.statusCode, 201)
  return res.body
}

test('batch moves check every original range, keep current metadata, and write all dates together', async t => {
  const request = client(await dataFileFor(t))
  const a = await createTestItem(request, 'Write')
  const b = await createTestItem(request, 'Review')
  const { body: updatedB } = await request('PATCH', '/api/events/' + b.id, { title: 'Peer review', state: 'wip' })
  const target = { start: '2026-12-02T14:00:00.000Z', end: '2026-12-02T15:00:00.000Z' }
  const [moveA, moveB] = [a, b].map(item => ({
    id: item.id, originalStart: item.start, originalEnd: item.end, ...target,
  }))
  for (const [entry, statuses] of [
    [{ ...moveB, originalEnd: '2026-12-01T10:30:00Z' }, [409]],
    [{ ...moveB, id: b.id + 100 }, [404, 409]],
    [{ ...moveB, id: a.id }, [400]],
    [{ ...moveB, end: target.start }, [400]],
  ]) {
    const failure = await request('POST', batchPath, { action: 'move', entries: [moveA, entry] })
    assert.ok(statuses.includes(failure.statusCode), JSON.stringify(failure))
    assert.deepEqual((await request('GET')).body, [a, updatedB])
  }
  const success = await request('POST', batchPath, { action: 'move', entries: [moveA, moveB] })
  assert.equal(success.statusCode, 200)
  const expected = [{ ...a, ...target }, { ...updatedB, ...target }]
  assert.deepEqual(success.body.items, expected)
  assert.deepEqual((await request('GET')).body, expected)
})

test('timed copies retain the snapshot’s groups and daily cuts retain the item’s current groups', async t => {
  const dataFile = await dataFileFor(t)
  const tags = ['design', 'review', 'release', 'urgent'].map(id => ({ id, isGroup: id !== 'urgent' }))
  await writeFile(join(dirname(dataFile), 'tags.json'), JSON.stringify(tags))
  const request = client(dataFile)
  const snapshot = await createTestItem(request, 'Review release notes', {
    start: new Date(2026, 11, 1, 9).toISOString(), end: new Date(2026, 11, 1, 10).toISOString(),
    tagIds: ['design', 'review', 'urgent'],
  })
  const edit = await request('PATCH', '/api/events/' + snapshot.id, { groupMove: { from: 'design', to: 'release' } })
  assert.equal(edit.statusCode, 200)

  const time = new Date(2026, 11, 3, 14, 30)
  const copy = await request('POST', batchPath, {
    action: 'copy', entries: shiftedEntries({ mode: 'copy', records: [snapshot] }, time),
  })
  assert.equal(copy.statusCode, 201)
  const [copied] = copy.body.items
  assert.equal(copied.start, time.toISOString())
  assert.deepEqual(copied.tagIds, ['design', 'review', 'urgent'])

  const cut = await request('POST', batchPath, {
    action: 'move', entries: shiftedEntries({ mode: 'cut', records: [snapshot] }, '2026-12-05'),
  })
  assert.equal(cut.statusCode, 200)
  const [moved] = cut.body.items
  assert.equal(moved.id, snapshot.id)
  assert.equal(moved.start, new Date(2026, 11, 5, 9).toISOString())
  assert.deepEqual(moved.tagIds, ['release', 'review', 'urgent'])
  assert.deepEqual((await request('GET')).body, [moved, copied])
})

test('batch copies use detached snapshots, remap copied parents and validate all items before issuing IDs', async t => {
  const dataFile = await dataFileFor(t)
  const request = client(dataFile)
  const external = await createTestItem(request, 'Target project')
  const parent = await createTestItem(request, 'Draft', { parentId: external.id })
  const child = await createTestItem(request, 'Revise', {
    parentId: parent.id, state: 'wip', stateName: 'Editing', descriptionPages: [{ id: 'notes', markdown: '**Keep**' }],
  })
  for (const item of [child, parent]) assert.equal((await request('DELETE', '/api/events/' + item.id)).statusCode, 204)
  const target = { start: '2026-12-07T12:00:00.000Z', end: '2026-12-07T13:00:00.000Z' }
  const originals = [child, parent].map(snapshot => ({ ...snapshot, ...target, createdAt: '2001-01-01T00:00:00.000Z' }))
  const before = JSON.parse(await readFile(dataFile, 'utf8'))
  for (const invalid of [
    { ...originals[1], id: child.id },
    { ...originals[1], parentId: 999 },
    { ...originals[1], tagIds: ['missing-tag'] },
    { ...originals[1], parentId: child.id },
  ]) {
    const res = await request('POST', batchPath, { action: 'copy', entries: [originals[0], invalid] })
    assert.equal(res.statusCode, 400, JSON.stringify(res))
    assert.deepEqual(JSON.parse(await readFile(dataFile, 'utf8')), before)
  }
  const success = await request('POST', batchPath, { action: 'copy', entries: originals })
  assert.equal(success.statusCode, 201)
  const copies = success.body.items
  assert.equal(copies.length, 2)
  const newParent = copies.find(item => item.title === parent.title)
  const newChild = copies.find(item => item.title === child.title)
  assert.deepEqual(copies.map(item => item.id).sort((a, b) => a - b), [before.lastIssuedId + 1, before.lastIssuedId + 2])
  for (const copy of copies) {
    assert.ok(Number.isFinite(Date.parse(copy.createdAt)))
    assert.notEqual(copy.createdAt, originals[0].createdAt)
  }
  assert.deepEqual(newParent, { ...parent, ...target, id: newParent.id, createdAt: newParent.createdAt })
  assert.deepEqual(newChild, { ...child, ...target, id: newChild.id, createdAt: newChild.createdAt, parentId: newParent.id })
  const parallel = await Promise.all([request, client(dataFile)].map(send =>
    send('POST', batchPath, { action: 'copy', entries: originals })))
  assert.ok(parallel.every(res => res.statusCode === 201))
  const stored = (await request('GET')).body
  assert.equal(stored.length, 7)
  assert.equal(new Set(stored.map(item => item.id)).size, 7)
  for (const { body } of parallel) {
    assert.equal(body.items.find(item => item.title === child.title).parentId, body.items.find(item => item.title === parent.title).id)
  }
})

test('batch deletion requires all descendants of selected parents and leaves unrelated items intact', async t => {
  const request = client(await dataFileFor(t))
  const parent = await createTestItem(request, 'Parent')
  const child = await createTestItem(request, 'Child', { parentId: parent.id })
  const grandchild = await createTestItem(request, 'Grandchild', { parentId: child.id })
  const unrelated = await createTestItem(request, 'Unrelated')
  const all = [parent, child, grandchild, unrelated]
  for (const [ids, statuses] of [
    [[parent.id, child.id], [409]],
    [[grandchild.id, 999], [404, 409]],
    [[grandchild.id, grandchild.id], [400]],
    [[grandchild.id, -1], [400]],
  ]) {
    const rejected = await request('POST', batchPath, { action: 'delete', ids })
    assert.ok(statuses.includes(rejected.statusCode), JSON.stringify(rejected))
    assert.deepEqual((await request('GET')).body, all)
  }
  const complete = await request('POST', batchPath, { action: 'delete', ids: [parent.id, grandchild.id, child.id] })
  assert.equal(complete.statusCode, 200)
  assert.ok(Array.isArray(complete.body.items))
  assert.deepEqual((await request('GET')).body, [unrelated])
  assert.equal((await createTestItem(request, 'Next')).id, unrelated.id + 1)
})
