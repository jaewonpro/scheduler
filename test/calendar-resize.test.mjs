import assert from 'node:assert/strict'
import test from 'node:test'
import { saveEventResize } from '../src/items/events-api.js'

process.env.TZ = 'America/New_York'

test('successive end and start resizes only write the moved handle and keep the repeated hour', async t => {
  const original = {
    id: 7, modifiedAt: 70,
    start: '2026-11-01T06:10:00.125Z', end: '2026-11-01T06:30:00.250Z',
  }
  let stored = original
  const writes = []
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    const patch = JSON.parse(body)
    const { expectedModifiedAt, ...fields } = patch
    assert.equal(expectedModifiedAt, stored.modifiedAt)
    writes.push(patch)
    stored = { ...stored, ...fields, modifiedAt: stored.modifiedAt + 1 }
    return Response.json(stored)
  })

  // The library reconstructs callback Dates from local wall-clock fields, losing the fold and milliseconds.
  const event = {
    id: '7', start: new Date(2026, 10, 1, 1, 10), end: new Date(2026, 10, 1, 1, 45),
    extendedProps: { item: original },
  }
  const endResize = { event, startDelta: { seconds: 0 }, endDelta: { seconds: 900 } }
  const first = await saveEventResize(endResize)
  assert.deepEqual(writes[0], { end: '2026-11-01T06:45:00.250Z', expectedModifiedAt: 70 })
  assert.equal(first.start, original.start)

  // A second gesture can still carry the original calendar snapshot while the first PATCH settles.
  const startResize = {
    event: { ...event, start: new Date(2026, 10, 1, 1, 5) },
    startDelta: { seconds: -300 }, endDelta: { seconds: 0 },
  }
  const second = await saveEventResize(startResize, first)
  assert.deepEqual(writes[1], { start: '2026-11-01T06:05:00.125Z', expectedModifiedAt: 71 })
  assert.equal(second.end, first.end)
  assert.equal(await saveEventResize({ ...startResize, oldEvent: event, startDelta: { seconds: 0 } }, second), second)
  assert.equal(writes.length, 2)
})

test('a day-sized resize across a clock change uses the displayed target wall time', async t => {
  const item = { id: 4, end: '2026-10-31T13:00:00.125Z', modifiedAt: 40 }
  const event = { id: '4', end: new Date(2026, 10, 1, 9), extendedProps: { item } }
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    assert.deepEqual(JSON.parse(body), { end: '2026-11-01T14:00:00.125Z', expectedModifiedAt: 40 })
    return Response.json({})
  })
  await saveEventResize({ event, startDelta: { seconds: 0 }, endDelta: { seconds: 86400 } })
})

test('resizing a subsecond bar to a full slot can have a zero pointer delta', async t => {
  const item = { id: 4, start: '2026-12-01T09:00:00.125Z', end: '2026-12-01T09:00:00.250Z', modifiedAt: 40 }
  const oldEvent = { id: '4', end: new Date('2026-12-01T09:00:00Z'), extendedProps: { item } }
  const event = { ...oldEvent, end: new Date('2026-12-01T09:30:00Z') }
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    assert.deepEqual(JSON.parse(body), { end: '2026-12-01T09:30:00.250Z', expectedModifiedAt: 40 })
    return Response.json({})
  })
  await saveEventResize({ event, oldEvent, startDelta: { seconds: 0 }, endDelta: { seconds: 0 } })
})
