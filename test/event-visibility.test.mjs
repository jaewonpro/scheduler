import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const events = '/api/events'
const draft = { title: 'Plan', start: '2026-12-01T09:00:00.000Z', end: null }

test('all views are the implicit default for existing and new events, including after a reset', async t => {
  const { dir, open } = await temporaryCalendar(t)
  await writeCalendarDatabase(join(dir, 'calendar.sqlite'), { items: [{ id: 1, ...draft }] })
  const request = open()
  const legacy = await request('GET', events + '/1')
  const created = await request('POST', events, draft)
  assert.equal(legacy.visibleIn, undefined)
  assert.equal(created.visibleIn, undefined)
  const all = { month: true, week: true, day: true }
  const unchanged = await request('PATCH', events + '/1', { visibleIn: all, expectedModifiedAt: legacy.modifiedAt })
  assert.deepEqual(unchanged, legacy)
  const hidden = await request('PATCH', events + '/1', { visibleIn: { week: false }, expectedModifiedAt: legacy.modifiedAt })
  assert.deepEqual(hidden.visibleIn, { ...all, week: false })
  const reset = await request('PATCH', events + '/1?view=summary', { visibleIn: { week: true }, expectedModifiedAt: hidden.modifiedAt })
  assert.equal(reset.visibleIn, undefined)
  assert.equal((await request('GET', events + '/1')).visibleIn, undefined)
})

test('partial view edits survive unrelated changes, reopening SQLite, copying and moving', async t => {
  const { open } = await temporaryCalendar(t)
  const request = open()
  const created = await request('POST', events + '?view=summary', { ...draft, visibleIn: { month: false } })
  assert.deepEqual(created.visibleIn, { month: false, week: true, day: true })
  const path = events + '/' + created.id
  const changed = await request('PATCH', path, { visibleIn: { day: false }, expectedModifiedAt: created.modifiedAt })
  const visibleIn = { month: false, week: true, day: false }
  assert.deepEqual(changed.visibleIn, visibleIn)
  assert.ok(changed.modifiedAt > created.modifiedAt)
  await request('PATCH', path, { visibleIn: { week: false }, expectedModifiedAt: created.modifiedAt }, 409)
  await request('PATCH', path, { title: 'Updated', expectedModifiedAt: changed.modifiedAt })
  await request.close()

  const reopened = open()
  assert.deepEqual((await reopened('GET', events))[0].visibleIn, visibleIn)
  const [detail] = await reopened('POST', events + '/details', { ids: [created.id] }, 200)
  assert.deepEqual(detail.visibleIn, visibleIn)
  const { items: [copy] } = await reopened('POST', events + '/batch', { action: 'copy', entries: [detail] })
  assert.deepEqual(copy.visibleIn, visibleIn)
  const move = {
    id: copy.id, originalStart: copy.start, originalEnd: copy.end, expectedModifiedAt: copy.modifiedAt,
    start: '2026-12-02T09:00:00.000Z', end: null,
  }
  const { items: [moved] } = await reopened('POST', events + '/batch?view=summary', { action: 'move', entries: [move] }, 200)
  assert.deepEqual(moved.visibleIn, visibleIn)
})

test('only boolean month, week and day settings are accepted on create, edit and batch copy', async t => {
  const { open } = await temporaryCalendar(t)
  const request = open()
  const visibleIn = { month: false, week: false, day: false }
  const item = await request('POST', events, { ...draft, visibleIn })
  assert.deepEqual(item.visibleIn, visibleIn)
  for (const invalid of [null, [], 'week', false, { month: 0 }, { day: 'false' }, { year: true }, { constructor: false }]) {
    await request('POST', events, { ...draft, visibleIn: invalid }, 400)
    await request('PATCH', events + '/' + item.id, { visibleIn: invalid, expectedModifiedAt: item.modifiedAt }, 400)
    await request('POST', events + '/batch', {
      action: 'copy', entries: [item, { ...item, id: 2, visibleIn: invalid }],
    }, 400)
  }
  assert.deepEqual(await request('GET', events + '/' + item.id), item)
  assert.equal((await request('GET', events)).length, 1)
})
