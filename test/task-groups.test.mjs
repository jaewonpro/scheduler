import assert from 'node:assert/strict'
import test from 'node:test'
import { createTaskRows, nextTaskGroupingChange } from '../src/management/tasks/task-groups.js'

function item(id, fields = {}) {
  return { id, title: `Task ${id}`, parentId: null, state: 'todo', stateName: '', tagIds: [], start: null, end: null, ...fields }
}

const now = new Date(2026, 6, 8, 9) // Wednesday, local time
const july = (day, hour = 0) => new Date(2026, 6, day, hour).toISOString()
const titles = groups => groups.map(group => group.title)
const ids = rows => rows.map(row => row.itemId)
const tags = [
  { id: 'a/b', name: 'Alpha', color: '#220099', priority: 3, isGroup: true },
  { id: 'none', name: 'Beta', color: '#110088', priority: 2, isGroup: true },
  { id: 'work', name: 'Work', color: '#008811', priority: 10, isGroup: false },
]

test('date buckets use the relevant date for each state and preserve chronological order inside categories', () => {
  const items = [
    item(3, { start: july(8, 8) }),
    item(1, { state: 'wip', start: july(3), end: july(8, 19) }),
    item(2, { start: now.toISOString(), end: july(15) }),
    item(4, { start: july(11, 23) }),
    item(5, { start: july(12) }),
    item(6, { start: new Date(2026, 7, 1).toISOString() }),
    item(7, { start: new Date(2027, 0, 1).toISOString() }),
    item(8, { start: july(1), state: 'wip' }),
    item(9, { end: july(30) }),
    item(10, { start: july(1), state: 'dead' }),
    item(11, { start: july(1), state: 'done' }),
  ]
  const groups = createTaskRows(items, [], 'date', new Set(), now)
  assert.deepEqual(titles(groups), [
    'Delayed', 'Today', 'This week', 'This month', 'This year', 'Later', 'Unscheduled', 'Halt', 'Done',
  ])
  assert.deepEqual(groups.map(group => ids(group.data[0].data)), [[3], [2, 1], [4], [5], [6], [7], [8, 9], [10], [11]])
})

test('weeks start on Sunday and the current week can extend into the following year', () => {
  const thursday = new Date(2026, 11, 31, 12)
  const items = [
    item(1, { start: new Date(2027, 0, 2, 12).toISOString() }),
    item(2, { start: new Date(2027, 0, 3).toISOString() }),
  ]
  const groups = createTaskRows(items, [], 'date', new Set(), thursday)
  assert.deepEqual(titles(groups), ['This week', 'Later', 'Halt', 'Done'])
  assert.deepEqual(groups.slice(-2).map(group => group.data), [[], []])
  assert.deepEqual(titles(createTaskRows([], [], 'date', new Set(), now)), ['Halt', 'Done'])
})

test('Date and Category swap levels, with independent expansion and one category per item', () => {
  const items = [
    item(1, { tagIds: ['none', 'work', 'a/b'], start: july(8, 20) }),
    item(2, { parentId: 1, state: 'done', tagIds: ['work'] }),
    item(3, { tagIds: ['a/b'], state: 'wip', end: july(5) }),
    item(4, { tagIds: ['a/b'], start: july(8, 12) }),
  ]
  const byCategory = createTaskRows(items, tags, 'category', new Set(), now)
  assert.deepEqual(titles(byCategory), ['Alpha', 'Beta', 'No category'])
  assert.deepEqual(byCategory.map(group => titles(group.data)), [['Delayed', 'Today'], ['Today'], ['Done']])
  assert.deepEqual(byCategory.map(group => group.data.map(sub => ids(sub.data))), [[[3], [4]], [[1]], [[2]]])

  const byDate = createTaskRows(items, tags, 'date', new Set(), now)
  assert.deepEqual(titles(byDate), ['Delayed', 'Today', 'Halt', 'Done'])
  assert.deepEqual(byDate.map(group => titles(group.data)), [['Alpha'], ['Alpha', 'Beta'], [], ['No category']])
  const today = byDate[1]
  const collapsed = createTaskRows(items, tags, 'date', new Set([today.id, today.data[0].id]), now)
  assert.equal(collapsed[1].open, false)
  assert.equal(collapsed[1].data[0].open, false)
  assert.equal(collapsed[1].data[1].open, true)
  function rowKeys(groups) { return groups.flatMap(row => [row.id, ...rowKeys(row.data ?? [])]) }
  for (const tree of [byCategory, byDate]) {
    const keys = rowKeys(tree)
    assert.equal(new Set(keys).size, keys.length)
    assert.deepEqual(keys.filter(key => typeof key === 'number').sort(), [1, 2, 3, 4])
  }
})

test('flat view preserves numeric task IDs and custom display fields', () => {
  const items = [
    item(10, { parentId: 1, state: 'wip', stateName: 'Compiling', tagIds: ['a/b', 'work'] }), item(1),
  ]
  const rows = createTaskRows(items, tags, 'none')
  assert.deepEqual(rows.map(row => row.id), [1, 10])
  assert.deepEqual(ids(rows), [1, 10])
  assert.equal(rows[1].stateLabel, 'Compiling')
  assert.equal(rows[1].stateDescription, 'WIP · Compiling')
  assert.equal(rows[1].state, 'wip')
  assert.equal(rows[1].tagNames, 'Work, Alpha')
  assert.deepEqual(rows[1].tags.map(tag => tag.color), ['#008811', '#220099'])
  assert.equal(rows[1].accent, '#008811')
  assert.equal(rows[0].accent, '#64748b')
  assert.ok(rows.every(row => row.data === undefined))
  assert.equal(items[0].id, 10)
})

test('the next refresh is just after a pending active date or at the next local midnight', () => {
  const before = new Date(2026, 6, 8, 8, 59, 59, 990)
  const items = [
    item(1, { state: 'done', start: before.toISOString() }),
    item(2, { state: 'wip', start: before.toISOString(), end: now.toISOString() }),
    item(3, { start: july(9, 15) }),
  ]
  assert.equal(nextTaskGroupingChange(items, before), now.getTime() + 1)
  assert.equal(nextTaskGroupingChange(items, now), now.getTime() + 1)
  assert.equal(nextTaskGroupingChange(items, now.getTime() + 1), Date.parse(july(9)))
  assert.equal(nextTaskGroupingChange([], new Date(2026, 2, 8)), new Date(2026, 2, 9).getTime())
})
