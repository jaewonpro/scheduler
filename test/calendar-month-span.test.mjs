import assert from 'node:assert/strict'
import test from 'node:test'
import { monthSpanDropEvent, monthSpanProjection } from '../src/calendar/month-span.js'

process.env.TZ = 'America/New_York'

function month(index) {
  return { type: 'dayGridMonth', currentStart: new Date(2026, index, 1), currentEnd: new Date(2026, index + 1, 1) }
}

function event(start, end) {
  return {
    id: '42', start: new Date(start), end: new Date(end ?? Date.parse(start) + 1000),
    extendedProps: { item: { start, end } },
  }
}

const longEvent = event('2026-10-15T15:00:00.321-04:00', '2026-12-15T15:00:00.987-05:00')

test('opposite edges clip to the logical month, and a cached projection can be restored', () => {
  const october = month(9), november = month(10), december = month(11)
  const outgoing = monthSpanProjection(longEvent, october)
  assert.equal(outgoing.extendedProps.monthClip, 'end')
  assert.deepEqual([outgoing.start, outgoing.end], [longEvent.start, october.currentEnd])
  assert.equal(outgoing.extendedProps.item, longEvent.extendedProps.item)
  assert.equal(monthSpanProjection(outgoing, october), null)

  const incoming = monthSpanProjection(outgoing, december)
  assert.equal(incoming.extendedProps.monthClip, 'start')
  assert.deepEqual([incoming.start, incoming.end], [december.currentStart, longEvent.end])
  assert.deepEqual(monthSpanProjection(incoming, november), longEvent)
  assert.deepEqual(monthSpanProjection(incoming, { type: 'timeGridWeek' }), longEvent)
  assert.equal(monthSpanProjection(longEvent, november), null)
})

test('a stale clipped date is corrected even if its edge marker still matches', () => {
  const view = month(9)
  const stale = { ...monthSpanProjection(longEvent, view), end: new Date(2026, 9, 30) }
  assert.deepEqual(monthSpanProjection(stale, view).end, view.currentEnd)
  assert.equal(monthSpanProjection(event('2026-10-05', null), view), null)
  assert.equal(monthSpanProjection(event('2026-10-05', '2026-10-06'), view), null)
})

test('dragging a partial uses both raw endpoints and the count of local days across DST', () => {
  const original = event('2026-10-31T15:00:00.321-04:00', '2026-12-15T15:00:00.987-05:00')
  const oldEvent = monthSpanProjection(original, month(11))
  const moved = { ...oldEvent, start: new Date(2026, 11, 2) }
  const result = monthSpanDropEvent({ oldEvent, event: moved })
  assert.equal(result.start.toISOString(), '2026-11-01T20:00:00.321Z')
  assert.equal(result.end.toISOString(), '2026-12-16T20:00:00.987Z')
  const next = { ...moved, start: new Date(2026, 11, 3) }
  const repeated = monthSpanDropEvent({ oldEvent: moved, event: next }, {
    start: result.start.toISOString(), end: result.end.toISOString(),
  })
  assert.equal(repeated.start.toISOString(), '2026-11-02T20:00:00.321Z')
  assert.equal(repeated.end.toISOString(), '2026-12-17T20:00:00.987Z')
})

test('zero movement preserves the second fall-back occurrence and ordinary drops pass through', () => {
  const original = event('2026-11-01T01:30:00.321-05:00', '2026-12-15T15:00:00.987-05:00')
  const projected = monthSpanProjection(original, month(10))
  const result = monthSpanDropEvent({ oldEvent: projected, event: projected })
  assert.deepEqual([result.start, result.end], [original.start, original.end])
  assert.equal(monthSpanDropEvent({ oldEvent: original, event: longEvent }), longEvent)
})
