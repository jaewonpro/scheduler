import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'

import { apiMiddleware } from '../server/server.mjs'
import { temporaryCalendar } from '../test-support/calendar-fixture.mjs'

test('proxied writes use the configured public origin and keep cross-site protection', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const publicOrigin = 'https://tasks.jaewon.pro'
  const request = open(apiMiddleware(join(dir, 'calendar.sqlite'), { publicOrigin }))
  const headers = {
    host: '127.0.0.1:9277',
    'x-forwarded-host': 'tasks.jaewon.pro',
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '192.0.2.1',
    origin: publicOrigin,
    'sec-fetch-site': 'same-origin',
  }
  const tag = await request('POST', '/api/tags', { name: 'New' }, 201, headers)
  const path = '/api/tags/' + tag.id
  const edit = { name: 'Updated', expectedModifiedAt: tag.modifiedAt }
  for (const origin of ['http://127.0.0.1:9277', 'http://tasks.jaewon.pro', 'https://tasks.jaewon.pro:444', 'null']) {
    await request('PATCH', path, edit, 403, { ...headers, origin })
  }
  await request('POST', '/api/events', {}, 403, {
    ...headers, origin: 'https://other.example', 'x-forwarded-host': 'other.example',
  })
  const updated = await request('PATCH', path, edit, 200, headers)
  const deletion = path + '?expectedModifiedAt=' + updated.modifiedAt
  await request('DELETE', deletion, undefined, 403, { ...headers, 'sec-fetch-site': 'cross-site' })
  await request('DELETE', deletion, undefined, 204, headers)
})

test('direct connections keep local origin checks and ignore proxy headers by default', async t => {
  const { open } = await temporaryCalendar(t)
  const request = open()
  const headers = { host: '127.0.0.1:9277', 'x-forwarded-host': 'tasks.jaewon.pro', 'x-forwarded-proto': 'https' }
  const body = { name: 'Local' }
  await request('POST', '/api/tags', body, 403, { ...headers, origin: 'https://tasks.jaewon.pro' })
  await request('POST', '/api/tags', body, 201, { ...headers, origin: 'http://127.0.0.1:9277' })
  await request('POST', '/api/tags', { name: 'No origin' }, 201, headers)
})

test('invalid public origins fail at startup', () => {
  for (const publicOrigin of ['', '*', 'null', 'ftp://example.org', 'https://user@example.org',
    'https://example.org/path', 'https://example.org/?query', 'https://example.org/#fragment']) {
    assert.throws(() => apiMiddleware(':memory:', { publicOrigin }), /CALENDAR_ORIGIN/)
  }
})

test('API route matching preserves method lists and distinguishes invalid IDs from unknown paths', async t => {
  const { dir } = await temporaryCalendar(t)
  const api = apiMiddleware(join(dir, 'calendar.sqlite'))
  const server = createServer(api)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const status = await fetch(base + '/api/status')
    assert.equal(status.status, 200)
    assert.equal(status.headers.get('cache-control'), 'no-store')
    const body = await status.json()
    assert.deepEqual(Object.keys(body), ['revision'])
    assert.match(body.revision, /\S/)
    const cases = [
      ['POST', '/api/status', 405, 'Method not allowed.', 'GET'],
      ['GET', '/api/status/extra', 404, 'NotFound'],
      ['PUT', '/api/events/', 405, 'Method not allowed.', 'GET, POST'],
      ['POST', '/api/events/1', 405, 'Method not allowed.', 'GET, PATCH, DELETE'],
      ['GET', '/api/events/batch', 405, 'Method not allowed.', 'POST'],
      ['GET', '/api/events/details/?view=summary', 405, 'Method not allowed.', 'POST'],
      ['POST', '/api/events/:id', 400, 'Invalid ID'],
      ['GET', '/api/events/details/1', 404, 'NotFound'],
      ['PATCH', '/api/tags', 405, 'Method not allowed.', 'GET, POST'],
      ['POST', '/api/tags/constructor', 405, 'Method not allowed.', 'GET, PATCH, DELETE'],
      ['GET', '/api/tags/%', 400, 'Invalid ID'],
    ]
    for (const [method, path, status, error, allow] of cases) {
      const response = await fetch(base + path, { method })
      const label = method + ' ' + path
      assert.equal(response.status, status, label)
      assert.equal(response.headers.get('allow'), allow ?? null, label)
      assert.equal(response.headers.get('cache-control'), 'no-store', label)
      assert.equal(response.headers.get('content-type'), 'application/json', label)
      assert.deepEqual(await response.json(), { error }, label)
    }
  } finally {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await api.close()
  }
})

test('status changes on local and external commits, deletion and reopening, but stays stable on reads and no-op edits', async t => {
  const { open } = await temporaryCalendar(t)
  const client = open()
  const other = open()
  const revision = async request => (await request('GET', '/api/status')).revision
  const initial = await revision(client)
  await client('GET', '/api/events')
  assert.equal(await revision(client), initial)

  const item = await client('POST', '/api/events', { title: 'Work', start: '2026-12-10T12:00:00Z' })
  const created = await revision(client)
  assert.notEqual(created, initial)
  await client('PATCH', '/api/events/' + item.id, { title: item.title, expectedModifiedAt: item.modifiedAt })
  assert.equal(await revision(client), created)

  const tag = await other('POST', '/api/tags', { name: 'Work' })
  const tagged = await revision(client)
  assert.notEqual(tagged, created)
  await other('DELETE', '/api/tags/' + tag.id + '?expectedModifiedAt=' + tag.modifiedAt)
  const untagged = await revision(client)
  assert.notEqual(untagged, tagged)
  await client('DELETE', '/api/events/' + item.id + '?expectedModifiedAt=' + item.modifiedAt)
  const deleted = await revision(client)
  assert.notEqual(deleted, untagged)
  assert.equal(await revision(client), deleted)

  await Promise.all([client.close(), other.close()])
  const reopened = open()
  const fresh = await revision(reopened)
  assert.notEqual(fresh, initial)
  assert.notEqual(fresh, deleted)
})

test('status reports unavailable storage instead of a successful health check', async t => {
  const { open } = await temporaryCalendar(t)
  const client = open()
  await client.close()
  t.mock.method(console, 'error', () => {})
  assert.deepEqual(await client('GET', '/api/status', undefined, 500), { error: 'Could not access the calendar storage.' })
})
