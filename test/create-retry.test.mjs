import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const start = '2026-12-09T09:00:00.000Z'

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-create-retry-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, { items: [] })

  return async (method, url, body, expectedStatus, key) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
    const headers = { 'content-type': 'application/json' }
    if (key !== undefined) headers['idempotency-key'] = key
    Object.assign(req, { method, url, headers, socket: {} })
    const res = { statusCode: 200, setHeader() {}, end(raw) { this.body = raw ? JSON.parse(raw) : undefined } }
    // Reopen for every request so replay, deletion and ID allocation exercise durable receipts.
    const handle = apiMiddleware(dbFile)
    try {
      await handle(req, res)
    } finally {
      await handle.close()
    }
    assert.equal(res.statusCode, expectedStatus, JSON.stringify(res.body))
    return res.body
  }
}

const cases = [
  {
    resource: 'events', field: 'title',
    original: { title: 'First', start, descriptionPages: [{ id: 'notes', markdown: 'Original Markdown' }] },
    reordered: { descriptionPages: [{ markdown: 'Original Markdown', id: 'notes' }], start, title: 'First' },
  },
  {
    resource: 'tags', field: 'name',
    original: { name: 'First', descriptionMarkdown: 'Original Markdown', priority: 1 },
    reordered: { priority: 1, descriptionMarkdown: 'Original Markdown', name: 'First' },
  },
]

for (const { resource, field, original, reordered } of cases) {
  test(`${resource} creation retries share one ID and replay the original response after a later edit`, async t => {
    const send = await fixture(t)
    const path = '/api/' + resource
    const key = randomUUID()
    const [created, retry] = await Promise.all([
      send('POST', path, original, 201, key),
      send('POST', path, reordered, 201, key),
    ])
    assert.deepEqual(retry, created)
    assert.deepEqual((await send('GET', path, undefined, 200)).map(row => row.id), [created.id])

    const recordPath = path + '/' + created.id
    const latest = await send('PATCH', recordPath, { [field]: 'Another edit', expectedModifiedAt: created.modifiedAt }, 200)
    assert.deepEqual(await send('POST', path, original, 201, key), created)
    assert.deepEqual(await send('GET', recordPath, undefined, 200), latest)
    const mismatch = await send('POST', path, { ...original, [field]: 'Different draft' }, 409, key)
    assert.equal(mismatch.code, 'creation_key_reused')

    await send('DELETE', recordPath + '?expectedModifiedAt=' + latest.modifiedAt, undefined, 204)
    const deleted = await send('POST', path, original, 410, key)
    assert.equal(deleted.code, 'creation_deleted')
    assert.equal(deleted.id, created.id)
    assert.deepEqual(await send('GET', path, undefined, 200), [])

    const a = await send('POST', path, original, 201)
    const b = await send('POST', path, original, 201)
    assert.deepEqual([a.id, b.id], resource === 'events' ? [2, 3] : ['t2', 't3'])
  })
}

test('replaying child creation preserves its original inherited group after tag deletion', async t => {
  const send = await fixture(t)
  const group = await send('POST', '/api/tags', { name: 'Group', isGroup: true }, 201)
  const parent = await send('POST', '/api/events', { title: 'Parent', start, tagIds: [group.id] }, 201)
  const draft = { title: 'Child', start, parentId: parent.id }
  const key = randomUUID()
  const child = await send('POST', '/api/events', draft, 201, key)
  assert.deepEqual(child.tagIds, [group.id])
  await send('DELETE', '/api/tags/' + group.id + '?expectedModifiedAt=' + group.modifiedAt, undefined, 204)
  assert.deepEqual(await send('POST', '/api/events', draft, 201, key), child)
  const latest = await send('GET', '/api/events/' + child.id, undefined, 200)
  assert.deepEqual(latest.tagIds, [])
  assert.ok(latest.modifiedAt > child.modifiedAt)
})
