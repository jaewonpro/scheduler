import assert from 'node:assert/strict'
import test from 'node:test'
import { eventTimeLabel } from '../src/calendar/event-time.js'

const time = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dateTime = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function event(start, end) {
  return {
    start: new Date(start ?? end),
    classNames: start && end ? [] : ['item-point'],
    extendedProps: { item: { start, end } },
  }
}

test('ordinary List items and both kinds of point keep their time-only labels', () => {
  const start = new Date(2026, 11, 9, 10).toISOString()
  const end = new Date(2026, 11, 9, 15).toISOString()
  assert.equal(eventTimeLabel(event(start, end), 'listWeek', '10 AM – 3 PM'), '10 AM – 3 PM')
  assert.equal(eventTimeLabel(event(start, null), 'listWeek', ''), time.format(new Date(start)))
  assert.equal(eventTimeLabel(event(null, end), 'listWeek', ''), time.format(new Date(end)))
})

test('multi-date List chunks show both raw local dates and times, even at midnight or across years', () => {
  const start = new Date(2026, 11, 31, 22)
  for (const end of [new Date(2027, 0, 1), new Date(2027, 0, 3, 15)]) {
    const entry = event(start.toISOString(), end.toISOString())
    const expected = `${dateTime.format(start)} – ${dateTime.format(end)}`
    assert.equal(eventTimeLabel(entry, 'listWeek', '10 PM – 12 AM'), expected)
    assert.equal(eventTimeLabel(entry, 'listWeek', '12 AM – 3 PM'), expected)
    assert.doesNotMatch(expected, /2026|2027/)
    assert.equal(eventTimeLabel(entry, 'timeGridWeek', '10 PM – 12 AM'), '10 PM – 12 AM')
    assert.equal(eventTimeLabel(entry, 'timeGridDay', '12 AM – 3 PM'), '12 AM – 3 PM')
  }
})
