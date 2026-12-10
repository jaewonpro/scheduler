import assert from 'node:assert/strict'
import test from 'node:test'
import { decodeCalendarClipboard, encodeCalendarClipboard, shiftedEntries } from '../src/calendar/clipboard.js'

// The test runner isolates this file. Exercise DST and calendar dates that differ from UTC.
process.env.TZ = 'America/New_York'
const origin = 'http://127.0.0.1:3000'
const item = {
  id: 7, title: 'Review', start: '2026-12-31T03:45:00.000Z', end: '2026-12-31T05:15:00.000Z',
  state: 'wip', stateName: 'checking', parentId: 2, tagIds: ['engineering', 'research', 'urgent'],
  descriptionPages: [{ id: 'notes', markdown: '**Agenda**\nMeet at nine.' }],
}

test('clipboard text round-trips full item snapshots and binds the operation to the originating calendar', () => {
  for (const mode of ['cut', 'copy']) {
    const token = crypto.randomUUID()
    const record = mode === 'cut' ? { ...item, modifiedAt: 7 } : item
    const text = encodeCalendarClipboard(mode, [record], token, origin)
    assert.ok(text.startsWith('Calendar month items v1: '))
    assert.deepEqual(decodeCalendarClipboard(text, origin), { mode, records: [record], token })
    assert.equal(decodeCalendarClipboard(text, 'http://127.0.0.1:3001'), null)
    assert.equal(decodeCalendarClipboard(text, 'null'), null)
  }
  assert.throws(() => encodeCalendarClipboard('cut', [item], null, origin))
})

test('unrelated text and malformed calendar data do not produce paste operations', () => {
  for (const text of ['Meeting notes', '{}', 'Calendar month items v1: {']) assert.equal(decodeCalendarClipboard(text, origin), null)
  const text = encodeCalendarClipboard('copy', [item], null, origin)
  assert.equal(decodeCalendarClipboard(text.replace(item.end, item.start), origin), null)
  assert.equal(decodeCalendarClipboard(text.replace('"mode":"copy"', '"mode":"delete"'), origin), null)
  assert.throws(() => encodeCalendarClipboard('copy', [item, item], null, origin))
})

test('copy anchors the earliest local day despite unordered selection and rolls the other items into the new year', () => {
  const next = { ...item, id: 8, parentId: 7, start: '2026-12-31T07:00:00.000Z', end: '2026-12-31T08:00:00.000Z' }
  const entries = shiftedEntries({ mode: 'copy', records: [next, item] }, '2027-01-01')
  assert.deepEqual(entries, [
    { ...next, start: '2027-01-02T07:00:00.000Z', end: '2027-01-02T08:00:00.000Z' },
    { ...item, start: '2027-01-02T03:45:00.000Z', end: '2027-01-02T05:15:00.000Z' },
  ])
  assert.equal(item.start, '2026-12-31T03:45:00.000Z')
})

test('cut shifts local starts independently across spring DST while preserving elapsed durations', () => {
  const first = { ...item, modifiedAt: 0, start: '2026-03-06T14:00:00.000Z', end: '2026-03-07T14:00:00.000Z' }
  const second = { ...item, id: 8, modifiedAt: 30, start: '2026-03-07T14:00:00.000Z', end: '2026-03-07T15:30:00.000Z' }
  const entries = shiftedEntries({ mode: 'cut', records: [first, second] }, '2026-03-07')
  assert.deepEqual(entries, [
    { id: 7, expectedModifiedAt: 0, originalStart: first.start, originalEnd: first.end, start: '2026-03-07T14:00:00.000Z', end: '2026-03-08T14:00:00.000Z' },
    { id: 8, expectedModifiedAt: 30, originalStart: second.start, originalEnd: second.end, start: '2026-03-08T13:00:00.000Z', end: '2026-03-08T14:30:00.000Z' },
  ])
})

test('moving within the same day retains the second occurrence of a repeated hour', () => {
  const repeated = { ...item, modifiedAt: 49, start: '2026-11-01T06:30:00.000Z', end: '2026-11-01T07:45:00.000Z' }
  const [entry] = shiftedEntries({ mode: 'cut', records: [repeated] }, '2026-11-01')
  assert.equal(entry.start, repeated.start)
  assert.equal(entry.end, repeated.end)
})

test('Week copy anchors the earliest unsnapped start to the target instant, including seconds and milliseconds', () => {
  const first = { ...item, start: '2026-11-14T12:13:39.123Z', end: '2026-11-14T12:18:39.123Z' }
  const next = { ...item, id: 8, start: '2026-11-14T12:15:10.028Z', end: '2026-11-14T12:16:11.270Z' }
  const target = new Date('2026-12-31T23:59:49.500-05:00')
  const entries = shiftedEntries({ mode: 'copy', records: [next, first] }, target)
  assert.deepEqual(entries, [
    { ...next, start: '2027-01-01T05:01:20.405Z', end: '2027-01-01T05:02:21.647Z' },
    { ...first, start: target.toISOString(), end: '2027-01-01T05:04:49.500Z' },
  ])
})

test('Week cut preserves elapsed spacing and durations when the destination spans a DST transition', () => {
  const first = { ...item, modifiedAt: 0, start: '2026-03-06T14:00:00.000Z', end: '2026-03-07T14:00:00.000Z' }
  const next = { ...item, id: 8, modifiedAt: 30, start: '2026-03-07T14:00:00.000Z', end: '2026-03-07T15:30:00.000Z' }
  const entries = shiftedEntries({ mode: 'cut', records: [first, next] }, new Date('2026-03-07T09:00:00-05:00'))
  assert.deepEqual(entries, [
    { id: first.id, expectedModifiedAt: 0, originalStart: first.start, originalEnd: first.end, start: '2026-03-07T14:00:00.000Z', end: '2026-03-08T14:00:00.000Z' },
    { id: next.id, expectedModifiedAt: 30, originalStart: next.start, originalEnd: next.end, start: '2026-03-08T14:00:00.000Z', end: '2026-03-08T15:30:00.000Z' },
  ])
})

test('Week paste can target the second occurrence of a repeated hour', () => {
  const target = new Date('2026-11-01T01:13:00-05:00')
  const [entry] = shiftedEntries({ mode: 'copy', records: [item] }, target)
  assert.equal(entry.start, '2026-11-01T06:13:00.000Z')
  assert.throws(() => shiftedEntries({ mode: 'copy', records: [item] }, new Date(NaN)), /destination time/)
})
