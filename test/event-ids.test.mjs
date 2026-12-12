import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'
import { shiftedEntries } from '../src/calendar/clipboard.js'
import { makeDraft } from '../src/items/item-model.js'

const schedule = { start: '2026-12-01T09:00:00Z', end: '2026-12-01T10:00:00Z' }

async function fixture(t, filename = 'calendar.sqlite') {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-item-ids-'))
  const file = join(dir, filename)
  const handlers = new Set()
  t.after(async () => {
    for (const handler of handlers) await handler.close()
    await rm(dir, { recursive: true, force: true })
  })

  function client() {
    const handler = apiMiddleware(file)
    handlers.add(handler)
    const request = handlerClient(handler)
    request.close = async () => {
      await handler.close()
      handlers.delete(handler)
    }
    return request
  }

  return { file, client }
}

function handlerClient(handle) {
  async function send(method, path, body) {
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
  async function readVersion(path) {
    const res = await send('GET', path)
    return res.body.modifiedAt ?? 0
  }
  // Model a fresh reader for tests about other API rules. Conflict tests pass
  // the exact version their caller observed, including deliberately stale ones.
  return async (method, path = '/api/events', body) => {
    if (method === 'PATCH' && body.expectedModifiedAt === undefined) {
      body = { ...body, expectedModifiedAt: await readVersion(path) }
    } else if (method === 'DELETE') {
      const url = new URL(path, 'http://localhost')
      if (!url.searchParams.has('expectedModifiedAt')) {
        url.searchParams.set('expectedModifiedAt', String(await readVersion(url.pathname)))
        path = url.pathname + url.search
      }
    } else if (path === '/api/events/batch' && body.action === 'delete' && !body.expectedVersions) {
      const records = (await send('GET', '/api/events')).body
      const versions = new Map(records.map(item => [item.id, item.modifiedAt]))
      body = { ...body, expectedVersions: Object.fromEntries(body.ids.map(id => [id, versions.get(id) ?? 0])) }
    } else if (path === '/api/events/batch' && body.action === 'move') {
      const records = (await send('GET', '/api/events')).body
      const versions = new Map(records.map(item => [item.id, item.modifiedAt]))
      body = { ...body, entries: body.entries.map(entry => ({ expectedModifiedAt: versions.get(entry.id) ?? 0, ...entry })) }
    }
    return send(method, path, body)
  }
}

function withNewVersion(before, after) {
  assert.ok(Number.isSafeInteger(after.modifiedAt) && after.modifiedAt > (before.modifiedAt ?? 0))
  return { ...before, modifiedAt: after.modifiedAt }
}

async function readFullItems(request) {
  const list = await request('GET')
  assert.equal(list.statusCode, 200)
  const ids = list.body.map(item => item.id)
  const details = await request('POST', '/api/events/details', { ids })
  assert.equal(details.statusCode, 200)
  return details.body
}

test('deleting an assigned group cleans every item in the configured store and preserves the other tags and IDs', async t => {
  const { file, client } = await fixture(t, 'custom-calendar.sqlite')
  await writeCalendarDatabase(file, { eventCounter: 12 })
  const request = client()
  const { body: group } = await request('POST', '/api/tags', { name: 'Project', isGroup: true })
  const { body: keep } = await request('POST', '/api/tags', { name: 'Review' })
  const a = await createTestItem(request, 'Parent', { tagIds: [group.id, keep.id] })
  const b = await createTestItem(request, 'Child', { parentId: a.id, tagIds: [group.id] })
  const c = await createTestItem(request, 'Other', { tagIds: [keep.id] })
  const path = '/api/tags/' + group.id
  assert.equal((await request('DELETE', path)).statusCode, 204)
  const { descriptionMarkdown, ...summary } = keep
  assert.deepEqual((await request('GET', '/api/tags')).body, [summary])
  const actual = await readFullItems(request)
  const expected = [{ ...withNewVersion(a, actual[0]), tagIds: [keep.id] }, { ...withNewVersion(b, actual[1]), tagIds: [] }, c]
  assert.deepEqual(actual, expected)
  assert.equal(a.id, 13)
  assert.equal((await request('DELETE', path)).statusCode, 404)
  assert.equal((await request('PATCH', '/api/events/' + a.id, { tagIds: [group.id] })).statusCode, 400)
})

test('deleting a tag handles legacy items and concurrent tag assignment', async t => {
  const { file, client } = await fixture(t)
  const old = { id: 't1', name: 'Archived' }
  const race = { id: 't2', name: 'Meeting' }
  const legacy = { id: 7, title: 'Legacy', ...schedule, tagIds: [old.id] }
  await writeCalendarDatabase(file, { items: [legacy], tags: [old, race] })
  const request = client()
  const [before] = await readFullItems(request)
  assert.equal((await request('DELETE', '/api/tags/' + old.id)).statusCode, 204)
  const [updated] = await readFullItems(request)
  assert.deepEqual(updated, { ...withNewVersion(before, updated), id: legacy.id, tagIds: [] })
  const [patch, deletion] = await Promise.all([
    request('PATCH', '/api/events/' + updated.id, { tagIds: [race.id] }),
    request('DELETE', '/api/tags/' + race.id),
  ])
  assert.ok([200, 400].includes(patch.statusCode))
  assert.equal(deletion.statusCode, 204)
  assert.deepEqual((await request('GET')).body[0].tagIds, [])
})

test('two tags on the same item cannot both be promoted, including in a legacy store', async t => {
  const { file, client } = await fixture(t)
  const a = { id: 't1', name: 'A' }
  const b = { id: 't2', name: 'B' }
  const item = { id: 12, title: 'Legacy item', tagIds: [a.id, b.id] }
  await writeCalendarDatabase(file, { items: [item], tags: [a, b] })
  const request = client()

  const responses = await Promise.all([a, b].map(tag => request('PATCH', '/api/tags/' + tag.id, { isGroup: true })))
  assert.deepEqual(responses.map(res => res.statusCode).sort(), [200, 409])
  assert.match(responses.find(res => res.statusCode === 409).body.error, new RegExp('#' + item.id + ' already has a group'))
  const tags = (await request('GET', '/api/tags')).body
  assert.equal(tags.filter(tag => tag.isGroup).length, 1)
  assert.deepEqual((await request('GET', '/api/events/' + item.id)).body.tagIds, [a.id, b.id])

  const current = tags.find(tag => tag.isGroup)
  const other = tags.find(tag => !tag.isGroup)
  assert.equal((await request('PATCH', '/api/tags/' + current.id, { isGroup: false })).statusCode, 200)
  assert.equal((await request('PATCH', '/api/tags/' + other.id, { isGroup: true })).statusCode, 200)
  assert.deepEqual((await request('GET', '/api/events/' + item.id)).body.tagIds, [a.id, b.id])
})

test('promoting a tag concurrently with assigning an item never adds a second group', async t => {
  const { client } = await fixture(t)
  const request = client()
  const { body: group } = await request('POST', '/api/tags', { name: 'A', isGroup: true })
  const { body: other } = await request('POST', '/api/tags', { name: 'B' })
  const item = await createTestItem(request, 'Original', { tagIds: [group.id] })
  const [assignment, promotion] = await Promise.all([
    request('PATCH', '/api/events/' + item.id, { tagIds: [group.id, other.id] }),
    request('PATCH', '/api/tags/' + other.id, { isGroup: true }),
  ])
  assert.ok(assignment.statusCode === 200 && promotion.statusCode === 409
    || assignment.statusCode === 400 && promotion.statusCode === 200)
  const saved = (await request('GET')).body.find(record => record.id === item.id)
  const tags = (await request('GET', '/api/tags')).body
  assert.deepEqual(tags.filter(tag => tag.isGroup && saved.tagIds.includes(tag.id)).map(tag => tag.id), [group.id])
})

test('concurrent creates allocate consecutive IDs and deletion survives restart', async t => {
  const { client } = await fixture(t)
  const servers = [client(), client()]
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
  await Promise.all(servers.map(send => send.close()))
  const restarted = client()
  assert.deepEqual((await restarted('GET')).body, [])
  const next = await restarted('POST', '/api/events', { ...schedule, title: 'Next' })
  assert.equal(next.statusCode, 201)
  assert.equal(next.body.id, ids.at(-1) + 1)
})

test('state names are optional, trim whitespace, and survive unrelated updates', async t => {
  const { client } = await fixture(t)
  const request = client()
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

  const unchanged = await request('PATCH', path, { state: 'wip' })
  assert.deepEqual(unchanged.body, moved.body)
  const finished = await request('PATCH', path, { state: 'done' })
  const doneStep = item.body.steps.find(step => step.state === 'done')
  assert.deepEqual(finished.body, {
    ...withNewVersion(moved.body, finished.body), currentPageId: doneStep.id, state: 'done', stateName: '',
  })
  const reopened = await request('PATCH', path, { state: 'wip', stateName: 'Rebuilding' })
  assert.deepEqual(reopened.body, {
    ...withNewVersion(finished.body, reopened.body), state: 'wip', currentPageId: moved.body.currentPageId,
    steps: moved.body.steps.map(step => step.id === moved.body.currentPageId ? { ...step, stateName: 'Rebuilding' } : step),
    stateName: 'Rebuilding',
  })
  assert.deepEqual(await readFullItems(client()), [reopened.body])
  assert.equal((await request('PATCH', path, { stateName: '' })).body.stateName, '')
})

test('state clicks use each step name and concurrent clicks from one baseline advance only once', async t => {
  const { client } = await fixture(t)
  const request = client()
  const { body: item } = await request('POST', '/api/events', {
    ...schedule, title: 'Review', stateName: 'Editorial',
  })
  const path = '/api/events/' + item.id
  let previous = item
  for (const target of [...item.steps.slice(1), item.steps[0]]) {
    const response = await request('PATCH', path, { cycleState: true })
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.body, {
      ...withNewVersion(previous, response.body), currentPageId: target.id, state: target.state, stateName: target.stateName,
    })
    previous = response.body
  }

  const click = { cycleState: true, expectedModifiedAt: previous.modifiedAt }
  const responses = await Promise.all([request, client()].map(send => send('PATCH', path, click)))
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 409])
  const winner = responses.find(response => response.statusCode === 200).body
  assert.equal(winner.currentPageId, item.steps[1].id)
  assert.equal(responses.find(response => response.statusCode === 409).body.code, 'version_conflict')
  assert.equal((await request('PATCH', path, { cycleState: true, state: 'dead' })).statusCode, 400)
  assert.deepEqual(await readFullItems(request), [winner])
})

test('replaying a committed state change with its stale version preserves later edits', async t => {
  const { client } = await fixture(t)
  const request = client()
  const item = await createTestItem(request, 'Deploy', { state: 'wip', stateName: 'Compiling' })
  const path = '/api/events/' + item.id
  const change = { expectedModifiedAt: item.modifiedAt, expectedState: { state: 'wip', stateName: 'Compiling' }, state: 'done', stateName: '' }
  const wrongItem = { ...change, expectedState: { ...change.expectedState, createdAt: '2001-01-01T00:00:00.000Z' } }
  assert.equal((await request('PATCH', path, wrongItem)).statusCode, 409)
  assert.equal((await request('PATCH', path, change)).statusCode, 200)
  assert.equal((await request('PATCH', path, wrongItem)).statusCode, 409)
  assert.equal((await request('PATCH', path, change)).body.code, 'version_conflict')
  await request('PATCH', path, { stateName: 'Shipped' })
  assert.equal((await request('PATCH', path, change)).statusCode, 409)
  await request('PATCH', path, { state: 'dead' })
  assert.equal((await request('PATCH', path, change)).statusCode, 409)
  assert.equal((await request('GET')).body[0].state, 'dead')
  const latest = (await request('GET', path)).body.modifiedAt
  assert.equal((await request('PATCH', path, { ...change, expectedModifiedAt: latest, title: 'Unexpected' })).statusCode, 400)
  assert.equal((await request('PATCH', path, { ...change, expectedModifiedAt: latest, expectedState: null })).statusCode, 400)
})

test('moving between groups replaces the current group and saves the dates atomically', async t => {
  const { file, client } = await fixture(t)
  const tags = ['alpha', 'beta', 'gamma', 'ordinary'].map(id => ({
    id, name: id, priority: 0, color: '#aabbcc', descriptionMarkdown: '',
    isGroup: id !== 'ordinary',
  }))
  await writeCalendarDatabase(file, { tags })
  const request = client()
  const { body: item } = await request('POST', '/api/events', {
    ...schedule, title: 'Review', tagIds: ['ordinary', 'alpha'],
  })
  const path = '/api/events/' + item.id
  const dates = { start: '2026-12-02T09:00:00.000Z', end: '2026-12-02T10:00:00.000Z' }
  const moved = await request('PATCH', path, { ...dates, groupMove: { from: 'alpha', to: 'beta' } })
  assert.equal(moved.statusCode, 200)
  assert.deepEqual(moved.body.tagIds, ['ordinary', 'beta'])
  assert.equal(moved.body.start, dates.start)
  assert.equal(moved.body.end, dates.end)

  const next = await request('PATCH', path, { ...dates, groupMove: { from: 'beta', to: 'gamma' } })
  assert.equal(next.statusCode, 200)
  assert.deepEqual(next.body.tagIds, ['ordinary', 'gamma'])

  const ambiguous = await request('PATCH', path, { ...schedule, groupMove: { from: 'gamma', to: 'alpha' }, tagIds: [] })
  assert.equal(ambiguous.statusCode, 400)
  assert.deepEqual(await readFullItems(request), [next.body])

  for (const groupMove of [
    { from: 'beta', to: 'alpha' },      // Another edit already removed the source.
    { from: 'ordinary', to: 'alpha' }, // A normal tag cannot act as a lane.
    { from: 'gamma', to: 'ordinary' },
    { from: 'gamma', to: 'missing' },
  ]) {
    const rejected = await request('PATCH', path, { ...schedule, groupMove })
    assert.ok([400, 409].includes(rejected.statusCode), JSON.stringify(rejected))
    assert.deepEqual(await readFullItems(request), [next.body])
  }
})

const batchPath = '/api/events/batch'

async function createTestItem(request, title, fields = {}) {
  const res = await request('POST', '/api/events', { ...schedule, title, ...fields })
  assert.equal(res.statusCode, 201)
  return res.body
}

test('creating and assigning a parent fill only a missing group and preserve existing tags', async t => {
  const { file, client } = await fixture(t)
  const tags = ['old', 'shared', 'new', 'parent-only', 'child-only'].map(id => ({
    id, name: id, isGroup: ['old', 'shared', 'new'].includes(id),
  }))
  await writeCalendarDatabase(file, { tags })
  const request = client()
  const parent = await createTestItem(request, 'Parent', { tagIds: ['new', 'parent-only'] })
  const created = await createTestItem(request, 'New child', { parentId: parent.id })
  assert.deepEqual(created.tagIds, ['new'])

  const child = await createTestItem(request, 'Existing item', { tagIds: ['old', 'child-only'] })
  const path = '/api/events/' + child.id
  const assigned = await request('PATCH', path, { parentId: String(parent.id) })
  assert.equal(assigned.statusCode, 200)
  assert.equal(assigned.body.parentId, parent.id)
  assert.deepEqual(assigned.body.tagIds, ['old', 'child-only'])

  const cleared = await request('PATCH', path, { tagIds: ['child-only'] })
  assert.deepEqual(cleared.body.tagIds, ['child-only'])
  const edited = await request('PATCH', path, { title: 'Revised', parentId: parent.id })
  assert.deepEqual(edited.body.tagIds, ['child-only'])
  assert.deepEqual((await request('PATCH', path, { parentId: null })).body.tagIds, ['child-only'])

  // The editor can clear inherited tags before saving a new item or an explicit reparent.
  const override = await request('PATCH', path, { parentId: parent.id, tagIds: [] })
  assert.deepEqual(override.body.tagIds, [])
  const ungrouped = await createTestItem(request, 'New child without a category', { parentId: parent.id, tagIds: [] })
  assert.deepEqual(ungrouped.tagIds, [])
})

test('conflicting group assignments leave the existing item and the ID counter intact', async t => {
  const { file, client } = await fixture(t)
  const tags = [
    { id: 'a', name: 'A', isGroup: true }, { id: 'b', name: 'B', isGroup: true }, { id: 'urgent', name: 'Urgent' },
  ]
  await writeCalendarDatabase(file, { tags, eventCounter: 20 })
  const request = client()
  const good = await createTestItem(request, 'First', { tagIds: ['urgent', 'b'] })
  for (const [method, path] of [['POST', '/api/events'], ['PATCH', '/api/events/' + good.id]]) {
    const failed = await request(method, path, { ...schedule, title: 'Invalid', tagIds: ['a', 'urgent', 'b'] })
    assert.equal(failed.statusCode, 400)
    assert.match(failed.body.error, /one group/i)
    assert.deepEqual(await readFullItems(request), [good])
  }
  assert.equal((await createTestItem(request, 'Next')).id, good.id + 1)
})

test('parent assignments reject self-links, deep descendants and concurrent reciprocal edits', async t => {
  const { client } = await fixture(t)
  const request = client()
  assert.equal((await request('POST', '/api/events', { ...schedule, title: 'Self', parentId: 1 })).statusCode, 400)
  const root = await createTestItem(request, 'Root')
  const child = await createTestItem(request, 'Child', { parentId: root.id })
  const leaf = await createTestItem(request, 'Leaf', { parentId: child.id })
  const before = [root, child, leaf]
  for (const parentId of [root.id, child.id, leaf.id]) {
    assert.equal((await request('PATCH', '/api/events/' + root.id, { parentId })).statusCode, 400)
    assert.deepEqual(await readFullItems(request), before)
  }
  const sibling = await createTestItem(request, 'Other root')
  const attempts = await Promise.all([
    request('PATCH', '/api/events/' + root.id, { parentId: sibling.id }),
    client()('PATCH', '/api/events/' + sibling.id, { parentId: leaf.id }),
  ])
  assert.deepEqual(attempts.map(result => result.statusCode).sort(), [200, 400])
  const stored = (await request('GET')).body
  assert.equal(stored.filter(item => item.parentId === null).length, 1)
})

test('group audit lists only multi-group items and leaves the database untouched', async t => {
  const { file } = await fixture(t)
  const tags = [
    { id: 'a', name: 'Engineering', isGroup: true }, { id: 'b', name: 'Research', isGroup: true },
    { id: 'c', name: 'Urgent', isGroup: false },
  ]
  const items = [
    { id: 1, title: 'Multi-group', tagIds: ['b', 'c', 'a'] },
    { id: 2, title: 'Single group', tagIds: ['c', 'a'] },
    { id: 3, title: 'No group' },
  ]
  const script = fileURLToPath(new URL('../scripts/audit-groups.mjs', import.meta.url))
  const runAudit = async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [script], {
      env: { ...process.env, CALENDAR_DB_FILE: file },
    })
    return JSON.parse(stdout)
  }
  const empty = await runAudit()
  assert.equal(empty.totalItems, 0)
  await assert.rejects(readFile(file), { code: 'ENOENT' })
  await writeCalendarDatabase(file, { items, tags })
  const before = await readFile(file)
  assert.deepEqual(await runAudit(), {
    dataFile: file, totalItems: 3, groupTags: 2, itemsWithMultipleGroups: 1,
    conflicts: [{ itemId: 1, groups: [{ id: 'b', name: 'Research' }, { id: 'a', name: 'Engineering' }] }],
  })
  assert.deepEqual(await readFile(file), before)
})

test('new drafts default to the current minute and preserve supplied dates', t => {
  const now = new Date('2026-11-30T12:07:53.719Z')
  t.mock.timers.enable({ apis: ['Date'], now })
  const start = new Date(schedule.start)
  const end = new Date(schedule.end)
  assert.equal(makeDraft().start, '2026-11-30T12:07:00.000Z')
  assert.equal(makeDraft().end, null)
  for (const [from, to] of [[null, null], [start, null], [null, end], [start, end]]) {
    const draft = makeDraft(from, to, 'planning', 'wip')
    assert.equal(draft.start, from?.toISOString() ?? '2026-11-30T12:07:00.000Z')
    assert.equal(draft.end, to?.toISOString() ?? null)
    assert.deepEqual(draft.tagIds, ['planning'])
    assert.equal(draft.state, 'wip')
  }
})

test('range reads preserve strict matching and offer half-open overlap for calendar views', async t => {
  const { file, client } = await fixture(t)
  await writeCalendarDatabase(file, { items: [
    { id: 1, title: 'Legacy backlog', start: null, end: null },
    { id: 2, title: 'Legacy deadline', start: null, end: new Date(schedule.end).toISOString() },
  ] })
  const request = client()
  const [withoutDates, endOnly] = await readFullItems(request)
  assert.equal(withoutDates.start, null)
  assert.equal(withoutDates.end, null)
  const startOnly = await createTestItem(request, 'Starts soon', { end: null })
  const scheduled = await createTestItem(request, 'Meeting')
  assert.equal(startOnly.start, scheduled.start)
  assert.equal(startOnly.end, null)
  assert.equal(endOnly.start, null)
  assert.equal(endOnly.end, scheduled.end)
  await request.close()
  const restarted = client()
  assert.deepEqual((await restarted('GET')).body.map(item => item.id), [withoutDates.id, endOnly.id, startOnly.id, scheduled.id])
  const before = '2026-12-01T08:00:00Z'
  const after = '2026-12-01T11:00:00Z'
  const allDated = [endOnly, startOnly, scheduled]
  for (const [params, strict, overlap] of [
    [{ start: before, end: after }, allDated, allDated],
    [{ start: schedule.start, end: schedule.end }, [], [startOnly, scheduled]],
    [{ start: '2026-12-01T09:15:00Z', end: '2026-12-01T09:45:00Z' }, [scheduled], [scheduled]],
    [{ start: '2026-12-01T09:15:00Z', end: schedule.end }, [], [scheduled]],
    [{ start: schedule.start, end: '2026-12-01T09:45:00Z' }, [], [startOnly, scheduled]],
    [{ start: before, end: schedule.start }, [], []],
    [{ start: schedule.end, end: after }, [], [endOnly]],
    [{ start: schedule.start }, [endOnly, scheduled], allDated],
    [{ end: schedule.end }, [startOnly, scheduled], [startOnly, scheduled]],
    [{ start: schedule.end }, [], [endOnly]],
    [{ end: schedule.start }, [], []],
  ]) {
    for (const [query, expected] of [[params, strict], [{ ...params, range: 'overlap' }, overlap]]) {
      const response = await restarted('GET', '/api/events?' + new URLSearchParams(query))
      assert.equal(response.statusCode, 200)
      assert.deepEqual(response.body.map(item => item.id), expected.map(item => item.id))
    }
  }
})

test('writes require a start and allow the end to be omitted, set, or cleared', async t => {
  const { client } = await fixture(t)
  const request = client()
  const existing = await createTestItem(request, 'Draft')
  const path = '/api/events/' + existing.id
  let saved = existing
  for (const [changes, start, end] of [
    [{ end: null }, existing.start, null],
    [{ end: schedule.end }, existing.start, existing.end],
  ]) {
    const updated = await request('PATCH', path, changes)
    assert.equal(updated.statusCode, 200)
    assert.deepEqual(updated.body, { ...withNewVersion(saved, updated.body), start, end })
    saved = updated.body
  }
  for (const missing of [{}, { end: schedule.end }, { start: null }, { start: null, end: schedule.end }]) {
    const response = await request('POST', '/api/events', { title: 'Missing start', ...missing })
    assert.equal(response.statusCode, 400)
    assert.match(response.body.error, /start date is required/i)
  }
  for (const invalid of [
    { start: null },
    { start: null, end: schedule.end },
    { start: null, end: null },
    { start: '2026-02-30T09:00:00Z', end: null },
    { start: schedule.start, end: '2026-12-01T09:00:00' },
    { start: schedule.start, end: false },
    { start: schedule.end, end: schedule.start },
    { start: schedule.start, end: schedule.start },
  ]) {
    assert.equal((await request('POST', '/api/events', { title: 'Invalid', ...invalid })).statusCode, 400)
    assert.equal((await request('PATCH', path, invalid)).statusCode, 400)
  }
  assert.deepEqual(await readFullItems(request), [saved])
  const next = await request('POST', '/api/events', { title: 'Next', start: schedule.start })
  assert.equal(next.statusCode, 201)
  assert.equal(next.body.end, null)
  assert.equal(next.body.id, existing.id + 1)
})

test('legacy missing-start items remain readable, repairable and deletable', async t => {
  const { file, client } = await fixture(t)
  const legacy = { id: 7, title: 'Legacy deadline', state: 'todo', start: null, end: schedule.end }
  const undated = { id: 8, title: 'Backlog' }
  await writeCalendarDatabase(file, { items: [legacy, undated] })
  const request = client()
  const path = '/api/events/7'
  const before = await readFullItems(request)
  assert.deepEqual(before.map(item => item.id), [7, 8])
  for (const changes of [
    { title: 'Changed' },
    { cycleState: true },
    { state: 'wip', stateName: '', expectedState: { state: 'todo', stateName: '' } },
  ]) {
    const rejected = await request('PATCH', path, changes)
    assert.equal(rejected.statusCode, 400)
    assert.match(rejected.body.error, /start date is required/i)
  }
  const invalidMove = { id: 7, originalStart: null, originalEnd: legacy.end, start: null, end: schedule.start }
  assert.equal((await request('POST', batchPath, { action: 'move', entries: [invalidMove] })).statusCode, 400)
  assert.deepEqual(await readFullItems(request), before)
  const repaired = await request('PATCH', path, { start: schedule.start })
  assert.equal(repaired.statusCode, 200)
  assert.equal(repaired.body.id, legacy.id)
  assert.equal(repaired.body.start, new Date(schedule.start).toISOString())
  assert.equal(repaired.body.end, new Date(legacy.end).toISOString())
  assert.equal((await request('DELETE', '/api/events/8')).statusCode, 204)
})

test('calendar batches reject undated or malformed entries and moves that change which dates exist', async t => {
  const { client } = await fixture(t)
  const request = client()
  const existing = await createTestItem(request, 'Draft')
  const move = { id: existing.id, ...schedule, originalStart: schedule.start, originalEnd: schedule.end }
  for (const dates of [{ start: undefined }, { end: undefined }, { start: null }, { start: null, end: null }, { start: 'invalid', end: null }]) {
    const copy = await request('POST', batchPath, { action: 'copy', entries: [existing, { ...existing, id: 20, ...dates }] })
    assert.equal(copy.statusCode, 400)
  }
  for (const dates of [{ start: undefined }, { end: undefined }, { start: null }, { end: null }, { start: null, end: null }]) {
    const incompleteMove = await request('POST', batchPath, { action: 'move', entries: [{ ...move, ...dates }] })
    assert.equal(incompleteMove.statusCode, 400)
  }
  for (const original of [{ originalStart: undefined }, { originalEnd: undefined }, { originalStart: null }, { originalEnd: null }]) {
    const invalid = await request('POST', batchPath, { action: 'move', entries: [{ ...move, ...original }] })
    assert.equal(invalid.statusCode, 400)
  }
  assert.deepEqual(await readFullItems(request), [existing])
  assert.equal((await createTestItem(request, 'Next')).id, existing.id + 1)
})

test('start-only items require fresh move versions and can be copied from detached snapshots', async t => {
  const { client } = await fixture(t)
  const request = client()
  const starts = await createTestItem(request, 'Begins', { end: null })
  const movedAt = '2026-12-08T08:00:00.000Z'
  const moved = { id: starts.id, originalStart: starts.start, originalEnd: null, start: movedAt, end: null }
  const edited = await request('PATCH', '/api/events/' + starts.id, { state: 'done' })
  const stale = await request('POST', batchPath, {
    action: 'move', entries: [{ ...moved, expectedModifiedAt: starts.modifiedAt }],
  })
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.body.code, 'version_conflict')
  for (const [change, status] of [
    [{ originalStart: movedAt }, 409],
    [{ end: '2026-12-08T09:00:00Z' }, 400],
  ]) {
    const res = await request('POST', batchPath, { action: 'move', entries: [{ ...moved, ...change }] })
    assert.equal(res.statusCode, status)
    assert.deepEqual(await readFullItems(request), [edited.body])
  }
  const response = await request('POST', batchPath, {
    action: 'move', entries: [{ ...moved, expectedModifiedAt: edited.body.modifiedAt }],
  })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.body.items, [{ ...withNewVersion(edited.body, response.body.items[0]), start: movedAt }])
  const copies = await request('POST', batchPath, { action: 'copy', entries: [starts] })
  assert.equal(copies.statusCode, 201)
  const [copy] = copies.body.items
  assert.ok(Number.isSafeInteger(copy.modifiedAt) && copy.modifiedAt > 0)
  assert.deepEqual(copy, { ...starts, id: starts.id + 1, createdAt: copy.createdAt, modifiedAt: copy.modifiedAt })
})

test('batch moves check every original range, keep current metadata, and write all dates together', async t => {
  const { client } = await fixture(t)
  const request = client()
  const a = await createTestItem(request, 'Write')
  const b = await createTestItem(request, 'Review')
  const { body: updatedB } = await request('PATCH', '/api/events/' + b.id, { title: 'Peer review', state: 'wip' })
  const target = { start: '2026-12-02T14:00:00.000Z', end: '2026-12-02T15:00:00.000Z' }
  const [moveA, moveB] = [a, b].map(item => ({
    id: item.id, originalStart: item.start, originalEnd: item.end, ...target,
  }))
  for (const [entry, statuses] of [
    [{ ...moveB, expectedModifiedAt: b.modifiedAt }, [409]],
    [{ ...moveB, originalEnd: '2026-12-01T10:30:00Z' }, [409]],
    [{ ...moveB, id: b.id + 100 }, [404, 409]],
    [{ ...moveB, id: a.id }, [400]],
    [{ ...moveB, end: target.start }, [400]],
  ]) {
    const failure = await request('POST', batchPath, { action: 'move', entries: [moveA, entry] })
    assert.ok(statuses.includes(failure.statusCode), JSON.stringify(failure))
    assert.deepEqual(await readFullItems(request), [a, updatedB])
  }
  const success = await request('POST', batchPath, { action: 'move', entries: [moveA, moveB] })
  assert.equal(success.statusCode, 200)
  const expected = [a, updatedB].map((item, index) => ({
    ...withNewVersion(item, success.body.items[index]), ...target,
  }))
  assert.deepEqual(success.body.items, expected)
  assert.deepEqual(await readFullItems(request), expected)
})

test('clipboard copies retain snapshot tags and a daily cut requires the observed version', async t => {
  const { file, client } = await fixture(t)
  const tags = ['design', 'review', 'release', 'urgent'].map(id => ({ id, name: id, isGroup: id !== 'urgent' }))
  await writeCalendarDatabase(file, { tags })
  const request = client()
  const item = await createTestItem(request, 'Review release notes', {
    start: new Date(2026, 11, 1, 9).toISOString(), end: new Date(2026, 11, 1, 10).toISOString(),
    tagIds: ['design', 'urgent'],
  })
  const snapshot = { ...item, tagIds: ['design', 'review', 'urgent'] }
  const edit = await request('PATCH', '/api/events/' + snapshot.id, { groupMove: { from: 'design', to: 'release' } })
  assert.equal(edit.statusCode, 200)

  const time = new Date(2026, 11, 3, 14, 30)
  const copy = await request('POST', batchPath, {
    action: 'copy', entries: shiftedEntries({ mode: 'copy', records: [snapshot] }, time),
  })
  assert.equal(copy.statusCode, 201)
  const [copied] = copy.body.items
  assert.equal(copied.start, time.toISOString())
  assert.deepEqual(copied.tagIds, ['design', 'urgent'])

  const staleCut = await request('POST', batchPath, {
    action: 'move', entries: shiftedEntries({ mode: 'cut', records: [snapshot] }, '2026-12-05'),
  })
  assert.equal(staleCut.statusCode, 409)
  assert.equal(staleCut.body.code, 'version_conflict')
  assert.deepEqual(await readFullItems(request), [edit.body, copied])
  const cut = await request('POST', batchPath, {
    action: 'move', entries: shiftedEntries({ mode: 'cut', records: [edit.body] }, '2026-12-05'),
  })
  assert.equal(cut.statusCode, 200)
  const [moved] = cut.body.items
  assert.equal(moved.id, snapshot.id)
  assert.equal(moved.start, new Date(2026, 11, 5, 9).toISOString())
  assert.deepEqual(moved.tagIds, ['release', 'urgent'])
  assert.deepEqual(await readFullItems(request), [moved, copied])
})

test('batch copies use detached snapshots, remap copied parents and validate all items before issuing IDs', async t => {
  const { client } = await fixture(t)
  const request = client()
  const external = await createTestItem(request, 'Target project')
  const parent = await createTestItem(request, 'Draft', { parentId: external.id })
  const child = await createTestItem(request, 'Revise', {
    parentId: parent.id, state: 'wip', stateName: 'Editing', descriptionPages: [{ id: 'notes', markdown: '**Keep**' }],
  })
  for (const item of [child, parent]) assert.equal((await request('DELETE', '/api/events/' + item.id)).statusCode, 204)
  const target = { start: '2026-12-07T12:00:00.000Z', end: '2026-12-07T13:00:00.000Z' }
  const originals = [child, parent].map(snapshot => ({ ...snapshot, ...target, createdAt: '2001-01-01T00:00:00.000Z', modifiedAt: 1 }))
  const before = [external]
  for (const invalid of [
    { ...originals[1], id: child.id },
    { ...originals[1], parentId: 999 },
    { ...originals[1], tagIds: ['missing-tag'] },
    { ...originals[1], parentId: child.id },
  ]) {
    const res = await request('POST', batchPath, { action: 'copy', entries: [originals[0], invalid] })
    assert.equal(res.statusCode, 400, JSON.stringify(res))
    assert.deepEqual(await readFullItems(request), before)
  }
  const success = await request('POST', batchPath, { action: 'copy', entries: originals })
  assert.equal(success.statusCode, 201)
  const copies = success.body.items
  assert.equal(copies.length, 2)
  const newParent = copies.find(item => item.title === parent.title)
  const newChild = copies.find(item => item.title === child.title)
  assert.deepEqual(copies.map(item => item.id).sort((a, b) => a - b), [child.id + 1, child.id + 2])
  for (const copy of copies) {
    assert.ok(Number.isFinite(Date.parse(copy.createdAt)))
    assert.ok(Number.isSafeInteger(copy.modifiedAt) && copy.modifiedAt > originals[0].modifiedAt)
    assert.notEqual(copy.createdAt, originals[0].createdAt)
  }
  assert.deepEqual(newParent, { ...parent, ...target, id: newParent.id, createdAt: newParent.createdAt, modifiedAt: newParent.modifiedAt })
  assert.deepEqual(newChild, { ...child, ...target, id: newChild.id, createdAt: newChild.createdAt, modifiedAt: newChild.modifiedAt, parentId: newParent.id })
  const parallel = await Promise.all([request, client()].map(send =>
    send('POST', batchPath, { action: 'copy', entries: originals })))
  assert.ok(parallel.every(res => res.statusCode === 201))
  const stored = (await request('GET')).body
  assert.equal(stored.length, 7)
  assert.equal(new Set(stored.map(item => item.id)).size, 7)
  for (const { body } of parallel) {
    assert.equal(body.items.find(item => item.title === child.title).parentId, body.items.find(item => item.title === parent.title).id)
  }
})

test('unconfirmed batch deletion of a complete subtree leaves unrelated items intact', async t => {
  const { client } = await fixture(t)
  const request = client()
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
    assert.deepEqual(await readFullItems(request), all)
  }
  const complete = await request('POST', batchPath, { action: 'delete', ids: [parent.id, grandchild.id, child.id] })
  assert.equal(complete.statusCode, 200)
  assert.ok(Array.isArray(complete.body.items))
  assert.deepEqual(await readFullItems(request), [unrelated])
  assert.equal((await createTestItem(request, 'Next')).id, unrelated.id + 1)
})

function confirmationToken(response, childCount) {
  assert.equal(response.statusCode, 409)
  assert.equal(response.body.code, 'has_children')
  assert.equal(response.body.childCount, childCount)
  assert.ok(typeof response.body.error === 'string' && response.body.error.length > 0)
  const token = response.body.confirmationToken
  assert.ok(typeof token === 'string' && token.length > 0)
  return token
}

function deleteItem(request, id, token) {
  const query = token ? '?' + new URLSearchParams({ orphanChildren: token }) : ''
  return request('DELETE', '/api/events/' + id + query)
}

test('confirmed single deletion detaches only immediate children and preserves their latest metadata', async t => {
  const { file, client } = await fixture(t)
  await writeCalendarDatabase(file, { eventCounter: 40 })
  const request = client()
  const { body: group } = await request('POST', '/api/tags', { name: 'Engineering', isGroup: true })
  const parent = await createTestItem(request, 'Parent')
  const child = await createTestItem(request, 'First child', {
    parentId: parent.id, state: 'wip', stateName: 'Reviewing', descriptionPages: [{ id: 'p1', markdown: '**Notes**' }],
  })
  const sibling = await createTestItem(request, 'Second child', { parentId: parent.id })
  const grandchild = await createTestItem(request, 'Grandchild', { parentId: child.id })
  const unrelated = await createTestItem(request, 'Unrelated')
  const before = [parent, child, sibling, grandchild, unrelated]
  const token = confirmationToken(await deleteItem(request, parent.id), 2)
  assert.deepEqual(await readFullItems(request), before)

  const edit = await request('PATCH', '/api/events/' + child.id, { title: 'Revised', tagIds: [group.id] })
  assert.equal(edit.statusCode, 200)
  assert.equal((await deleteItem(request, parent.id, token)).statusCode, 204)
  const stored = await readFullItems(request)
  const expected = [
    { ...withNewVersion(edit.body, stored[0]), parentId: null },
    { ...withNewVersion(sibling, stored[1]), parentId: null }, grandchild, unrelated,
  ]
  assert.deepEqual(stored, expected)
  assert.equal((await createTestItem(request, 'Next')).id, unrelated.id + 1)
})

test('batch confirmation tracks the selected IDs and parent links even when child count stays unchanged', async t => {
  const { client } = await fixture(t)
  const request = client()
  const first = await createTestItem(request, 'First parent')
  const second = await createTestItem(request, 'Second parent', { parentId: first.id })
  const child = await createTestItem(request, 'Child', { parentId: first.id })
  const grandchild = await createTestItem(request, 'Grandchild', { parentId: child.id })
  const other = await createTestItem(request, 'Other')
  function remove(ids, orphanChildren) {
    return request('POST', batchPath, { action: 'delete', ids, orphanChildren })
  }

  const selected = [first.id, second.id]
  const original = confirmationToken(await remove(selected), 1)
  const edit = await request('PATCH', '/api/events/' + child.id, { parentId: second.id })
  assert.equal(edit.statusCode, 200)
  const moved = confirmationToken(await remove(selected, original), 1)
  assert.notEqual(moved, original)
  const changedSelection = [second.id, other.id]
  const final = confirmationToken(await remove(changedSelection, moved), 1)
  assert.notEqual(final, moved)
  assert.deepEqual(await readFullItems(request), [first, second, edit.body, grandchild, other])
  const success = await remove([other.id, second.id], final)
  assert.equal(success.statusCode, 200)
  const survivors = await readFullItems(request)
  assert.deepEqual(survivors, [first, { ...withNewVersion(edit.body, survivors[1]), parentId: null }, grandchild])
  assert.equal((await createTestItem(request, 'Next')).id, other.id + 1)
})

test('single delete asks again after a child is replaced or the last child is reassigned', async t => {
  const { client } = await fixture(t)
  const request = client()
  const parent = await createTestItem(request, 'Parent')
  const old = await createTestItem(request, 'Old child', { parentId: parent.id })
  const original = confirmationToken(await deleteItem(request, parent.id), 1)
  const child = await createTestItem(request, 'New child', { parentId: parent.id })
  const release = id => request('PATCH', '/api/events/' + id, { parentId: null })
  const releasedOld = await release(old.id)
  assert.equal(releasedOld.statusCode, 200)
  const replaced = confirmationToken(await deleteItem(request, parent.id, original), 1)
  assert.notEqual(replaced, original)
  const releasedChild = await release(child.id)
  assert.equal(releasedChild.statusCode, 200)
  const none = confirmationToken(await deleteItem(request, parent.id, replaced), 0)
  assert.notEqual(none, replaced)
  const remaining = [releasedOld, releasedChild].map((result, index) => {
    const previous = [old, child][index]
    return { ...withNewVersion(previous, result.body), parentId: null }
  })
  assert.deepEqual(await readFullItems(request), [parent, ...remaining])
  assert.equal((await deleteItem(request, parent.id, none)).statusCode, 204)
  assert.deepEqual(await readFullItems(request), remaining)
})
