import assert from 'node:assert/strict'
import test from 'node:test'
import { eventSource } from '../src/items/events-api.js'
import { itemAccent, itemPresentation, toCalendarEvent } from '../src/items/item-model.js'
import { contrastingTextColor } from '../src/items/tag-colors.js'

const week = { start: new Date('2026-12-06T00:00:00Z'), end: new Date('2026-12-13T00:00:00Z') }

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
  assert.deepEqual([...queries[1]], [['start', week.start.toISOString()], ['end', week.end.toISOString()]])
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
