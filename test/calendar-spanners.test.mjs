import assert from 'node:assert/strict'
import test from 'node:test'
import { classifySpanner, groupSpanners, spannerPeriod } from '../src/calendar/spanners.js'
import { eventFilterForViews } from '../src/calendar/view-filters.js'
import { toCalendarEvent } from '../src/items/item-model.js'

const range = {
  type: 'dayGridMonth',
  currentStart: new Date('2026-12-01T00:00:00Z'),
  currentEnd: new Date('2027-01-01T00:00:00Z'),
  activeStart: new Date('2026-11-29T00:00:00Z'),
  activeEnd: new Date('2027-01-03T00:00:00Z'),
}
const from = +range.currentStart
const to = +range.currentEnd
const visibleFrom = +range.activeStart
const visibleTo = +range.activeEnd

function interval(start, end, id = 1, state = 'todo') {
  const iso = time => time == null ? null : new Date(time).toISOString()
  return toCalendarEvent({ id, state, title: 'Task ' + id, start: iso(start), end: iso(end) }, [])
}

test('Day, Week, Month and the weekly List have spanner groups', () => {
  for (const [type, label] of [
    ['timeGridDay', 'day'], ['timeGridWeek', 'week'], ['dayGridMonth', 'month'],
    ['listWeek', 'week'], ['resourceTimelineWeek', null], ['resourceTimelineMonth', null],
  ]) {
    assert.equal(spannerPeriod(type), label)
    const result = classifySpanner(interval(from, to), { ...range, type })
    assert.deepEqual(result, label && { group: 'allPeriod', starts: true, ends: true })
  }
  assert.equal(classifySpanner(interval(from, to), null), null)
  assert.equal(classifySpanner(interval(from, to), { type: range.type }), null)
})

test('All month uses the named month and flags endpoints in any visible cell', () => {
  for (const [start, end, starts, ends] of [
    [visibleFrom - 1, visibleTo + 1, false, false],
    [visibleFrom, visibleTo + 1, true, false],
    [visibleFrom - 1, visibleTo, false, true],
    [from - 1, to + 1, true, true],
    [from, to, true, true],
  ]) {
    assert.deepEqual(classifySpanner(interval(start, end), range), { group: 'allPeriod', starts, ends })
  }
})

test('a two-day event across Nov 30 and Dec 1 stays on both complete month grids', () => {
  const review = interval(Date.parse('2026-11-30T10:00:00Z'), Date.parse('2026-12-01T12:00:00Z'), 12)
  const november = { type: 'dayGridMonth',
    currentStart: new Date('2026-11-01T00:00:00Z'), currentEnd: range.currentStart,
    activeStart: new Date('2026-11-01T00:00:00Z'), activeEnd: new Date('2026-12-06T00:00:00Z') }
  for (const view of [november, range]) assert.equal(groupSpanners([review], view).ids.has(12), false)
  assert.equal(classifySpanner(interval(Date.parse('2026-12-31T10:00:00Z'), visibleTo), range), null)
})

test('weekly List uses the same period boundaries as Week and its own saved filters', () => {
  const week = { type: 'timeGridWeek', currentStart: new Date('2026-12-06T00:00:00Z'),
    currentEnd: new Date('2026-12-13T00:00:00Z') }
  const list = { ...week, type: 'listWeek' }
  const start = +week.currentStart, end = +week.currentEnd
  const full = interval(start - 1, end + 1)
  const partial = interval(start + 1, end + 1, 2, 'dead')
  const contained = interval(start + 1, end - 1, 3)
  const events = [full, partial, contained]
  assert.deepEqual(groupSpanners(events, list), groupSpanners(events, week))

  full.extendedProps.item.visibleIn = { week: false }
  const filter = eventFilterForViews({ listWeek: { excludedTagIds: [], excludedStates: ['dead'] } })
  const visible = view => groupSpanners(events, view, event => filter({ event, view }))
  assert.deepEqual(visible(list), {
    thisPeriod: [], allPeriod: [{ event: full, starts: false, ends: false }], ids: new Set([1]), hasEndpoint: false,
  })
  assert.deepEqual(visible(week), {
    thisPeriod: [{ event: partial, starts: true, ends: false }], allPeriod: [], ids: new Set([2]), hasEndpoint: true,
  })
})

test('partial spanners must cross a boundary and overlap the period by positive duration', () => {
  for (const [start, end, expected] of [
    [visibleFrom - 1, visibleFrom + 1, { group: 'thisPeriod', starts: false, ends: true }],
    [visibleTo - 1, visibleTo + 1, { group: 'thisPeriod', starts: true, ends: false }],
    [visibleFrom - 1, visibleFrom, null], [visibleTo, visibleTo + 1, null],
    [visibleFrom - 2, visibleFrom - 1, null], [visibleTo + 1, visibleTo + 2, null],
    [from, to - 1, null], [from + 1, to, null], [from + 1, to - 1, null],
  ]) {
    const event = interval(start, end)
    // Deliberately give the display dates full coverage. Only the original item dates count.
    Object.assign(event, { start: range.currentStart, end: range.currentEnd })
    assert.deepEqual(classifySpanner(event, range), expected)
  }
})

test('point items, unscheduled items and invalid intervals are excluded', () => {
  for (const event of [
    interval(null, from), interval(from, null), interval(from, from), interval(to, from),
    { extendedProps: { item: { start: null, end: null } } },
    { extendedProps: { item: { start: 'invalid', end: range.currentEnd.toISOString() } } },
    { start: range.currentStart, end: range.currentEnd },
  ]) assert.equal(classifySpanner(event, range), null)
})

test('each list interleaves Todo by start and WIP by end, followed by Halt and Done by end', () => {
  function groupedIds(events, group) {
    return groupSpanners(events, range)[group].map(({ event }) => Number(event.id))
  }
  const full = [
    interval(from - 1, to + 2, '10'), interval(from - 1, to + 4, '2'),
    interval(from - 50, to + 10, '3', 'wip'), interval(from - 50, to, '4', 'wip'),
    interval(from - 8, to + 10, '6', 'dead'), interval(from - 7, to + 1, '7', 'dead'),
    interval(from - 9, to + 9, '8', 'done'), interval(from - 6, to, '9', 'done'),
  ]
  assert.deepEqual(groupedIds(full, 'allPeriod'), [2, 10, 4, 3, 7, 6, 9, 8])
  const partial = [
    interval(visibleFrom - 1, from + 1, '5', 'done'), interval(visibleFrom - 1, from + 2, '6', 'dead'),
    interval(to - 1, visibleTo + 1, '1'), interval(visibleFrom - 1, from + 2, '2', 'wip'),
    interval(visibleFrom - 1, from + 1, '3'),
  ]
  assert.deepEqual(groupedIds(partial, 'thisPeriod'), [3, 2, 1, 6, 5])
})

test('visible spanners count once and only their endpoints activate the indicator', () => {
  const hidden = interval(from, to, '1')
  hidden.extendedProps.item.visibleIn = { month: false }
  const excludedState = interval(from - 1, to, '2', 'dead')
  const excludedTag = interval(visibleFrom - 1, from + 1, '3')
  excludedTag.extendedProps.tags = [{ id: 'private' }]
  const full = interval(visibleFrom - 1, visibleTo + 1, '4')
  const filter = eventFilterForViews({ dayGridMonth: { excludedTagIds: ['private'], excludedStates: ['dead'] } })
  const isVisible = event => filter({ event, view: range })
  const events = [hidden, excludedState, excludedTag, full, { ...full, id: 4 }, interval(from + 1, to - 1, '5')]
  const allPeriod = [{ event: full, starts: false, ends: false }]
  assert.deepEqual(groupSpanners(events, range, isVisible), { thisPeriod: [], allPeriod, ids: new Set([4]), hasEndpoint: false })

  const partial = interval(to - 1, visibleTo + 1, '6')
  assert.deepEqual(groupSpanners([...events, partial], range, isVisible), {
    thisPeriod: [{ event: partial, starts: true, ends: false }], allPeriod, ids: new Set([4, 6]), hasEndpoint: true,
  })
  assert.equal(groupSpanners([interval(from, to + 1)], range).hasEndpoint, true)
})
