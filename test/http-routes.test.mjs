import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'

import { apiMiddleware } from '../server/server.mjs'
import { temporaryCalendar } from '../test-support/calendar-fixture.mjs'

test('API route matching preserves method lists and distinguishes invalid IDs from unknown paths', async t => {
  const { dir } = await temporaryCalendar(t)
  const api = apiMiddleware(join(dir, 'calendar.sqlite'))
  const server = createServer(api)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const cases = [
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
