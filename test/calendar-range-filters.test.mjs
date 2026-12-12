import assert from 'node:assert/strict'
import test from 'node:test'
import { eventSource } from '../src/items/events-api.js'
import { eventFilterForViews } from '../src/calendar/view-filters.js'
import { itemAccent, itemPresentation, toCalendarEvent } from '../src/items/item-model.js'
import { contrastingTextColor } from '../src/items/tag-colors.js'

const week = { start: new Date('2026-12-06T00:00:00Z'), end: new Date('2026-12-13T00:00:00Z') }

test('event visibility applies independently to Month, Week and Day without saved filters', () => {
  const filter = eventFilterForViews({})
  const views = ['dayGridMonth', 'timeGridWeek', 'timeGridDay', 'listWeek', 'resourceTimelineWeek', 'resourceTimelineMonth']
  function visibleViews(visibleIn) {
    const event = toCalendarEvent({ id: 1, start: week.start.toISOString(), visibleIn }, [])
    return views.filter(type => filter({ event, view: { type } }))
  }
  assert.deepEqual(visibleViews(undefined), views)
  assert.deepEqual(visibleViews({ month: false }), views.slice(1))
  assert.deepEqual(visibleViews({ week: false }), views.filter(view => view !== 'timeGridWeek'))
  assert.deepEqual(visibleViews({ day: false }), views.filter(view => view !== 'timeGridDay'))
  assert.deepEqual(visibleViews({ month: false, week: false, day: false }), views.slice(3))
})

test('event visibility and the existing per-view tag and state filters must both allow an item', () => {
  const filter = eventFilterForViews({
    dayGridMonth: { excludedStates: [], excludedTagIds: ['personal'] },
    timeGridWeek: { excludedStates: [], excludedTagIds: ['personal'] },
    listWeek: { excludedStates: ['todo'], excludedTagIds: [] },
    resourceTimelineMonth: { excludedStates: [], excludedTagIds: ['work', 'personal'] },
  })
  const event = toCalendarEvent({
    id: 1, start: week.start.toISOString(), tagIds: ['work', 'personal'],
    visibleIn: { month: false, week: true, day: true },
  }, [{ id: 'work' }, { id: 'personal' }])
  const shown = type => filter({ event, view: { type } })
  assert.equal(shown('dayGridMonth'), false)
  assert.equal(shown('timeGridWeek'), true)
  assert.equal(shown('listWeek'), false)
  assert.equal(shown('resourceTimelineMonth'), false)
})

test('the highest-priority checked tag colors a mixed calendar item without changing its tags or group', () => {
  const tags = [
    { id: 'work', name: 'Work', priority: 1, color: '#ffffcc' },
    { id: 'team', name: 'Team', priority: 8, color: '#222222', isGroup: true },
  ]
  const item = { id: 1, title: 'Handoff', start: week.start.toISOString(), tagIds: ['work', 'team'] }
  const event = toCalendarEvent(item, tags)
  const assigned = event.extendedProps.tags
  assert.equal(itemAccent(assigned, ['team']), '#ffffcc')
  assert.equal(contrastingTextColor(itemAccent(assigned, ['team'])), '#000')
  assert.equal(itemAccent(assigned, []), '#222222')
  assert.equal(contrastingTextColor(itemAccent(assigned, [])), '#fff')
  assert.equal(itemAccent([], []), '#64748b')
  assert.deepEqual(assigned.map(tag => tag.id), ['team', 'work'])
  assert.deepEqual(event.resourceIds, ['team'])
  assert.equal(itemPresentation(item, tags).accent, '#222222')
})

test('range requests encode per-view exclusions and still return the full tag picker', async t => {
  const queries = []
  const tags = [{ id: 'group/1', name: 'Group' }]
  let excluded = ['group/1', '', 'with & spaces']
  let receivedTags
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, searchParams } = new URL(url, 'http://calendar.test')
    if (pathname === '/api/tags') {
      assert.equal(searchParams.size, 0)
      return Response.json(tags)
    }
    queries.push(searchParams)
    return Response.json([])
  })
  const source = eventSource(() => {}, definitions => { receivedTags = definitions }, () => excluded)
  await source.events(week)
  assert.deepEqual(queries[0].getAll('excludeTag'), excluded)
  assert.deepEqual(receivedTags, tags)
  assert.equal(source.needsTagRefetch([...excluded, 'narrower']), false)
  assert.equal(source.needsTagRefetch([...excluded].reverse()), false)
  assert.equal(source.needsTagRefetch(['group/1', 'with & spaces']), true)
  assert.equal(source.needsTagRefetch(['different']), true)

  excluded = []
  await source.events(week)
  assert.deepEqual(Object.fromEntries(queries[1]), {
    start: week.start.toISOString(), end: week.end.toISOString(), range: 'overlap',
  })
  assert.equal(source.needsTagRefetch(['more restricted']), false)
})

test('a wider request replaces an in-flight subset even when the obsolete transport completes late', async t => {
  const obsolete = Promise.withResolvers()
  const started = Promise.withResolvers()
  let excluded = ['hidden']
  let tagReads = 0
  const received = []
  const errors = []
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/api/tags') return Response.json([{ id: String(++tagReads) }])
    if (url.includes('excludeTag=')) {
      started.resolve()
      await obsolete.promise
    }
    return Response.json([])
  })
  const source = eventSource(message => errors.push(message), tags => received.push(tags[0].id), () => excluded)
  const first = source.events(week)
  await started.promise
  assert.equal(source.needsTagRefetch(['hidden', 'another']), false)
  excluded = []
  assert.equal(source.needsTagRefetch(excluded), true)
  source.cancel()
  await source.events(week)
  obsolete.resolve()
  await assert.rejects(first, { name: 'AbortError' })
  assert.deepEqual(received, ['2'])
  assert.deepEqual(errors, [''])
})
