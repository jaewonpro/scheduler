import assert from 'node:assert/strict'
import test from 'node:test'
import { shiftedEntries } from '../src/calendar/clipboard.js'
import { saveEventPosition } from '../src/items/events-api.js'
import { toCalendarEvent } from '../src/items/item-model.js'

const start = '2026-12-08T10:00:00.418Z'
const end = '2026-12-08T12:00:00.000Z'
const item = { id: 1, modifiedAt: 14, title: 'Handoff', start, end }

test('start-only items drag as points and legacy due-only items stay visible for repair', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json({})
  })
  const startOnly = { ...item, end: null }
  const point = toCalendarEvent(startOnly, [])
  assert.equal(point.start, start)
  assert.equal(Date.parse(point.end) - Date.parse(start), 1000)
  assert.equal(point.title, 'Starts · Handoff')
  assert.notEqual(point.startEditable, false)
  assert.equal(point.durationEditable, false)
  assert.equal(point.extendedProps.item, startOnly)
  const target = new Date('2026-12-09T08:00:00.000Z')
  await saveEventPosition({ ...point, start: target, end: new Date(+target + 1000) }, { id: 'team-a' }, { id: 'team-b' })
  assert.deepEqual(requests, [{ expectedModifiedAt: 14, start: '2026-12-09T08:00:00.418Z', groupMove: { from: 'team-a', to: 'team-b' } }])
  const legacy = { ...item, start: null }
  const due = toCalendarEvent(legacy, [])
  assert.equal(due.start, end)
  assert.equal(due.title, 'Due · Handoff')
  assert.equal(due.startEditable, false)
  assert.equal(due.durationEditable, false)
  assert.equal(due.extendedProps.item, legacy)
  assert.throws(() => saveEventPosition(due), /start date in the editor/)
  const timed = toCalendarEvent(item, [])
  assert.equal(timed.title, item.title)
  assert.notEqual(timed.durationEditable, false)
  assert.equal(timed.start, start)
  assert.equal(timed.end, end)
  const backlog = { ...item, start: null, end: null }
  assert.equal(toCalendarEvent(backlog, []), null)
  assert.throws(() => saveEventPosition({ extendedProps: { item: backlog } }), /start date in the editor/)
  assert.equal(requests.length, 1)
})

test('Week cuts and Month copies preserve blank ends and reject older snapshots missing a start', () => {
  const starts = { ...item, id: 2, start: end, end: null }
  const records = [starts, item]
  const shifted = shiftedEntries({ mode: 'cut', records }, new Date('2026-12-10T08:00:00Z'))
  assert.deepEqual(shifted, [
    { id: 2, expectedModifiedAt: 14, originalStart: end, originalEnd: null, start: '2026-12-10T09:59:59.582Z', end: null },
    { id: 1, expectedModifiedAt: 14, originalStart: start, originalEnd: end, start: '2026-12-10T08:00:00.000Z', end: '2026-12-10T09:59:59.582Z' },
  ])
  const anchor = new Date(start)
  anchor.setDate(anchor.getDate() + 1)
  const localDay = [anchor.getFullYear(), String(anchor.getMonth() + 1).padStart(2, '0'), String(anchor.getDate()).padStart(2, '0')].join('-')
  const copies = shiftedEntries({ mode: 'copy', records }, localDay)
  assert.deepEqual(copies, [
    { ...starts, start: '2026-12-09T12:00:00.000Z' },
    { ...item, start: '2026-12-09T10:00:00.418Z', end: '2026-12-09T12:00:00.000Z' },
  ])
  for (const mode of ['copy', 'cut']) {
    assert.throws(() => shiftedEntries({ mode, records: [starts, { ...item, start: null }] }, localDay), /start date for item #1/)
  }
})
