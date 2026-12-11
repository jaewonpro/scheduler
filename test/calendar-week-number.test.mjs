import assert from 'node:assert/strict'
import test from 'node:test'
import { formatWeekTitle, weekHasEvents, weekLabel } from '../src/calendar/week-number.js'

process.env.TZ = 'America/New_York'

test('Month shows every week touched by the selection, excluding a Sunday midnight end', () => {
  const first = new Date(2026, 11, 6)
  const second = new Date(2026, 11, 13)
  const third = new Date(2026, 11, 20)
  const spanning = { start: new Date(2026, 11, 12, 15), end: third }
  const point = { start: third, end: new Date(+third + 1000) }

  assert.equal(weekHasEvents(first, []), false)
  assert.equal(weekHasEvents(first, [spanning]), true)
  assert.equal(weekHasEvents(second, [spanning]), true)
  assert.equal(weekHasEvents(third, [spanning]), false)
  assert.equal(weekHasEvents(second, [point]), false)
  assert.equal(weekHasEvents(third, [spanning, point]), true)
})

test('month rows end at local midnight in both daylight-saving transition weeks', () => {
  for (const start of [new Date(2026, 2, 8), new Date(2026, 10, 1)]) {
    const sunday = new Date(start)
    sunday.setDate(start.getDate() + 7)
    assert.equal(weekHasEvents(start, [{ start: new Date(+sunday - 1000), end: sunday }]), true)
    assert.equal(weekHasEvents(start, [{ start: sunday, end: new Date(+sunday + 1000) }]), false)
  }
})

test('the weekly title matches the Month row number across a year boundary', () => {
  const sunday = new Date(2026, 11, 27)
  assert.equal(weekLabel(sunday), 'W53')
  assert.match(formatWeekTitle(sunday, new Date(2027, 0, 2)), /\(W53\)$/)
})
