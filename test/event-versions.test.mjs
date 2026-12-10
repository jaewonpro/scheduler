import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const start = '2026-12-01T09:00:00.000Z'

async function fixture(t, items = []) {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-event-versions-'))
  const servers = []
  t.after(async () => {
    for (const { server, handle } of servers) {
      await new Promise(resolve => server.close(resolve))
      await handle.close()
    }
    await rm(dir, { recursive: true, force: true })
  })
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, { items })
  async function openClient() {
    const handle = apiMiddleware(dbFile)
    const server = createServer(handle)
    servers.push({ server, handle })
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const url = 'http://127.0.0.1:' + server.address().port + '/api/events'
    return async function request(method, path = '', body) {
      const res = await fetch(url + path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      return { status: res.status, body: res.status === 204 ? null : await res.json() }
    }
  }
  const request = await openClient()
  async function create(title, extra = {}) {
    const response = await request('POST', '', { title, start, ...extra })
    assert.equal(response.status, 201, JSON.stringify(response.body))
    return response.body
  }
  return { request, create, openClient, dbFile }
}

function assertStale(response, modifiedAt) {
  assert.equal(response.status, 409, JSON.stringify(response.body))
  assert.equal(response.body.code, 'version_conflict')
  assert.equal(response.body.modifiedAt, modifiedAt)
}

test('legacy items keep their baseline until changed, and the committed version is visible on another connection', async t => {
  const { request, openClient } = await fixture(t, [{ id: 4, title: 'Legacy', start, end: null }])
  assert.equal((await request('GET')).body[0].modifiedAt, 0)
  assert.equal((await request('GET', '/4')).body.modifiedAt, 0)
  assert.equal((await request('POST', '/details', { ids: [4] })).body[0].modifiedAt, 0)
  const unchanged = await request('PATCH', '/4', { title: 'Legacy', expectedModifiedAt: 0 })
  assert.equal(unchanged.status, 200, JSON.stringify(unchanged.body))
  assert.equal(unchanged.body.modifiedAt, 0)
  const saved = await request('PATCH', '/4', { title: 'Updated', expectedModifiedAt: 0 })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.ok(saved.body.modifiedAt > 0)
  const secondClient = await openClient()
  const reopened = await secondClient('GET', '/4')
  assert.equal(reopened.status, 200)
  assert.equal(reopened.body.title, 'Updated')
  assert.equal(reopened.body.modifiedAt, saved.body.modifiedAt)
})

test('competing edits at the same millisecond advance once and reject a stale retry or delete', async t => {
  const { request, create, openClient } = await fixture(t)
  const item = await create('Draft')
  const secondClient = await openClient()
  assert.ok(Number.isSafeInteger(item.modifiedAt) && item.modifiedAt > 0)
  t.mock.method(Date, 'now', () => item.modifiedAt)
  const path = '/' + item.id
  const responses = await Promise.all([
    request('PATCH', path, { title: 'First', expectedModifiedAt: item.modifiedAt }),
    secondClient('PATCH', path, { title: 'Second', expectedModifiedAt: item.modifiedAt }),
  ])
  assert.deepEqual(responses.map(res => res.status).sort(), [200, 409])
  const saved = responses.find(res => res.status === 200).body
  assert.equal(saved.modifiedAt, item.modifiedAt + 1)
  assertStale(responses.find(res => res.status === 409), saved.modifiedAt)
  const noop = await request('PATCH', path, { title: saved.title, expectedModifiedAt: saved.modifiedAt })
  assert.equal(noop.status, 200)
  assert.equal(noop.body.modifiedAt, saved.modifiedAt)
  assertStale(await request('PATCH', path, { title: saved.title, expectedModifiedAt: item.modifiedAt }), saved.modifiedAt)
  assertStale(await request('DELETE', path + '?expectedModifiedAt=' + item.modifiedAt), saved.modifiedAt)
  for (const expectedModifiedAt of [undefined, null, String(saved.modifiedAt), -1, 1.5]) {
    assert.equal((await request('PATCH', path, { title: 'Invalid', expectedModifiedAt })).status, 400)
  }
  for (const query of ['', '?expectedModifiedAt=', '?expectedModifiedAt=-1', '?expectedModifiedAt=10&expectedModifiedAt=20']) {
    assert.equal((await request('DELETE', path + query)).status, 400)
  }
  assert.equal((await request('GET', path)).body.title, saved.title)
})

test('bulk moves and deletes check every selected version before changing any record', async t => {
  const { request, create } = await fixture(t)
  const items = [await create('One'), await create('Two')]
  const later = '2026-12-02T09:00:00.000Z'
  const entries = items.map(item => ({
    id: item.id, originalStart: item.start, originalEnd: item.end, start: later, end: null, expectedModifiedAt: item.modifiedAt,
  }))
  const edited = await request('PATCH', '/' + items[1].id, { title: 'Renamed', expectedModifiedAt: items[1].modifiedAt })
  const batch = body => request('POST', '/batch', body)
  assertStale(await batch({ action: 'move', entries }), edited.body.modifiedAt)
  assert.equal((await request('GET', '/' + items[0].id)).body.start, start)
  entries[1].expectedModifiedAt = edited.body.modifiedAt
  const move = await batch({ action: 'move', entries })
  assert.equal(move.status, 200, JSON.stringify(move.body))
  const [first, second] = move.body.items
  assert.ok(first.modifiedAt > items[0].modifiedAt)
  assert.ok(second.modifiedAt > edited.body.modifiedAt)
  const ids = [first.id, second.id]
  const expectedVersions = { [first.id]: first.modifiedAt, [second.id]: edited.body.modifiedAt }
  assertStale(await batch({ action: 'delete', ids, expectedVersions }), second.modifiedAt)
  assert.equal((await batch({ action: 'delete', ids, expectedVersions: { [first.id]: first.modifiedAt } })).status, 400)
  assert.deepEqual((await request('GET')).body.map(item => item.id), ids)
  expectedVersions[second.id] = second.modifiedAt
  assert.equal((await batch({ action: 'delete', ids, expectedVersions })).status, 200)
  assert.deepEqual((await request('GET')).body, [])
})

test('an interrupted writer releases its transaction without changing the event or consuming its next ID', async t => {
  const { create, request, dbFile } = await fixture(t)
  const saved = await create('Committed')
  const recordsModule = new URL('../server/storage/sqlite/records.mjs', import.meta.url).href
  const worker = `
    import { DatabaseSync } from 'node:sqlite'
    import { CalendarRecords } from ${JSON.stringify(recordsModule)}
    const db = new DatabaseSync(process.argv[1])
    const store = new CalendarRecords(db)
    db.exec('PRAGMA cache_size = 1')
    db.exec('BEGIN IMMEDIATE')
    const id = Number(process.argv[2])
    store.putEvent({ ...store.getEvent(id), title: 'Uncommitted' })
    store.setCounter('event', id + 10)
    console.log('transaction open')
    setInterval(() => {}, 60_000)
  `
  const writer = promisify(execFile)(process.execPath, [
    '--input-type=module', '-e', worker, dbFile, String(saved.id),
  ], { windowsHide: true, timeout: 15_000 })
  const [ready] = await Promise.race([once(writer.child.stdout, 'data'), writer])
  assert.ok(writer.child.kill('SIGKILL'))
  await assert.rejects(writer, { signal: 'SIGKILL' })
  assert.equal(String(ready).trim(), 'transaction open')

  const afterCrash = await request('GET', '/' + saved.id)
  assert.equal(afterCrash.status, 200, JSON.stringify(afterCrash.body))
  assert.equal(afterCrash.body.title, saved.title)
  assert.equal(afterCrash.body.modifiedAt, saved.modifiedAt)
  assert.equal((await create('After recovery')).id, saved.id + 1)
})

test('confirmed deletion versions orphaned children, and detached copies get a fresh version', async t => {
  const { request, create } = await fixture(t)
  const parent = await create('Parent')
  const child = await create('Child', { parentId: parent.id })
  const other = await create('Other')
  const path = '/' + parent.id + '?expectedModifiedAt=' + parent.modifiedAt
  const confirmation = await request('DELETE', path)
  assert.equal(confirmation.body.code, 'has_children')
  assert.equal((await request('DELETE', path + '&orphanChildren=' + confirmation.body.confirmationToken)).status, 204)
  const orphan = (await request('GET', '/' + child.id)).body
  assert.equal(orphan.parentId, null)
  assert.ok(orphan.modifiedAt > child.modifiedAt)
  assert.equal((await request('GET', '/' + other.id)).body.modifiedAt, other.modifiedAt)
  t.mock.method(Date, 'now', () => parent.modifiedAt + 2000)
  const copied = await request('POST', '/batch', { action: 'copy', entries: [parent] })
  assert.equal(copied.status, 201, JSON.stringify(copied.body))
  assert.equal(copied.body.items[0].modifiedAt, parent.modifiedAt + 2000)
  assert.notEqual(copied.body.items[0].id, parent.id)
})
