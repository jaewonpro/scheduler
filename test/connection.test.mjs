import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { get } from 'svelte/store'
import { connection } from '../src/items/connection.js'
import { loadItems, setItemState } from '../src/items/events-api.js'

function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const page = new EventTarget()
  page.document = new EventTarget()
  const calls = []
  const probe = { revision: 'v1', page, calls, offlineCount: 0, refreshes: [] }
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    if (url !== '/api/status') return probe.request(url, options)
    if (probe.status) return probe.status(options)
    return Response.json({ revision: probe.revision })
  })
  const stop = connection.start({
    onOffline: () => probe.offlineCount++,
    onRefresh: recovered => probe.refreshes.push(recovered),
  }, page)
  t.after(stop)
  return Object.assign(probe, {
    stop,
    async tick(ms) {
      t.mock.timers.tick(ms)
      await setImmediate()
    },
  })
}

test('only changed revisions require a refresh, and background polling pauses until visible', async t => {
  const app = setup(t)
  await connection.check()
  assert.deepEqual(app.calls, ['/api/status'])
  await app.tick(15_000)
  assert.equal(app.calls.length, 2)
  assert.deepEqual(app.refreshes, [])
  app.page.document.hidden = true
  app.page.document.dispatchEvent(new Event('visibilitychange'))
  app.revision = 'v2'
  await app.tick(60_000)
  assert.equal(app.calls.length, 2)
  app.page.document.hidden = false
  app.page.document.dispatchEvent(new Event('visibilitychange'))
  await app.tick(0)
  assert.deepEqual(app.refreshes, [false])
  app.stop()
  await app.tick(60_000)
  app.page.dispatchEvent(new Event('online'))
  assert.equal(app.calls.length, 3)
})

test('disconnected checks retry after 30 seconds, and a manual check reconnects immediately', async t => {
  const app = setup(t)
  await connection.check()
  app.status = () => Response.json({ message: 'Invalid status' })
  assert.equal(await connection.check(), false)
  assert.equal(connection.offline, true)
  await app.tick(29_999)
  assert.equal(app.calls.length, 2)
  await app.tick(1)
  assert.equal(app.calls.length, 3)
  assert.equal(app.offlineCount, 1)
  app.status = null
  const manual = connection.check()
  assert.equal(get(connection).checking, true)
  assert.equal(await manual, true)
  assert.equal(get(connection).checking, false)
  assert.equal(connection.offline, false)
  assert.deepEqual(app.refreshes, [true])
  await app.tick(15_000)
  assert.equal(app.calls.length, 5)
})

test('a stalled check times out and retries without allowing a second check in parallel', async t => {
  const app = setup(t)
  await connection.check()
  app.status = ({ signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })
  const check = connection.check()
  assert.equal(connection.check(), check)
  await app.tick(5_000)
  assert.equal(await check, false)
  assert.equal(app.offlineCount, 1)
  app.status = null
  await app.tick(30_000)
  assert.deepEqual(app.refreshes, [true])
})

test('a failed write overrides an older check and blocks queued and new writes without replay', async t => {
  const app = setup(t)
  await connection.check()
  const delayed = Promise.withResolvers()
  app.status = () => delayed.promise
  const older = connection.check()
  app.request = () => { throw new TypeError('Network failure') }
  const first = setItemState(1, 'wip', '', 102)
  const queued = setItemState(2, 'done', '', 101)
  await assert.rejects(first, /Network failure/)
  await assert.rejects(queued, /read-only/)
  await assert.rejects(setItemState(3, 'todo', '', 100), /read-only/)
  delayed.resolve(Response.json({ revision: 'v1' }))
  assert.equal(await older, false)
  assert.equal(connection.offline, true)
  app.status = null
  app.page.dispatchEvent(new Event('online'))
  await app.tick(0)
  assert.deepEqual(app.refreshes, [true])
  assert.deepEqual(app.calls, ['/api/status', '/api/status', '/api/events/1?view=summary', '/api/status'])
})

test('a quick reconnect cannot release writes waiting behind a stalled request', async t => {
  const app = setup(t)
  await connection.check()
  const stalled = Promise.withResolvers()
  app.request = () => stalled.promise
  const first = setItemState(1, 'wip', '', 102)
  const queued = setItemState(2, 'done', '', 101)
  await app.tick(0)
  app.status = () => new Response(null, { status: 503 })
  assert.equal(await connection.check(), false)
  app.status = null
  assert.equal(await connection.check(), true)
  stalled.reject(new TypeError('Old request failed'))
  await assert.rejects(first, /Old request failed/)
  await assert.rejects(queued, /Connection interrupted/)
  assert.equal(connection.offline, false)
  assert.deepEqual(app.calls.filter(url => url.startsWith('/api/events')), ['/api/events/1?view=summary'])
})

test('canceled reads and version conflicts leave the app connected', async t => {
  const app = setup(t)
  await connection.check()
  const controller = new AbortController()
  app.request = (_, { signal }) => {
    controller.abort()
    signal.throwIfAborted()
  }
  await assert.rejects(loadItems(controller.signal), { name: 'AbortError' })
  app.request = () => Response.json({ error: 'Changed' }, { status: 409 })
  await assert.rejects(setItemState(1, 'done', '', 101), { status: 409 })
  assert.equal(app.offlineCount, 0)
  assert.equal(connection.offline, false)
})
