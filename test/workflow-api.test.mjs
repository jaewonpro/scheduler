import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const events = '/api/events'
const start = '2026-12-01T09:00:00.000Z'
const step = (id, state, stateName = '') => ({ id, state, stateName })
const page = (id, markdown = '') => ({ id, markdown })

async function fixture(t, oldItems = []) {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, { items: oldItems })
  const request = open(dbFile)
  function update(item, changes, status = 200) {
    return request('PATCH', events + '/' + item.id, { ...changes, expectedModifiedAt: item.modifiedAt }, status)
  }
  return { request, update }
}

test('new items start with three blank workflow pages and a board drop appends a missing state', async t => {
  const { request, update } = await fixture(t)
  const item = await request('POST', events, { title: 'Plan', start }, 201)
  assert.deepEqual(item.steps, [step('todo', 'todo'), step('wip', 'wip'), step('done', 'done')])
  assert.deepEqual(item.descriptionPages, [page('todo'), page('wip'), page('done')])
  assert.equal(item.currentPageId, 'todo')
  assert.equal(item.state, 'todo')
  assert.equal(Number.isSafeInteger(item.modifiedAt), true)

  const halted = await update(item, { state: 'dead' })
  assert.deepEqual(halted.steps.slice(0, 3), item.steps)
  assert.deepEqual(halted.steps.slice(3), [step(halted.currentPageId, 'dead')])
  assert.deepEqual(halted.descriptionPages, [...item.descriptionPages, page(halted.currentPageId)])
  assert.equal(halted.state, 'dead')
  const resumed = await update(halted, { cycleState: true })
  assert.equal(resumed.currentPageId, 'todo')
})

test('cycling follows page order, and board drops use the first step with the requested state', async t => {
  const { request, update } = await fixture(t)
  const steps = [step('build', 'wip', 'Compiling'), step('test', 'wip', 'Testing'), step('release', 'done', 'Shipped')]
  const descriptionPages = [page('build', '**Build** notes'), page('test', 'Suite is green'), page('release', 'Shipped.')]
  const item = await request('POST', events, { title: 'Publish', start, steps, currentPageId: 'build', descriptionPages }, 201)
  const summaries = await request('GET', events)
  assert.deepEqual(summaries[0].steps, steps)
  assert.equal(summaries[0].currentPageId, 'build')
  assert.equal(summaries[0].descriptionPreview, 'Build notes')
  assert.equal(Object.hasOwn(summaries[0], 'descriptionPages'), false)

  const second = await update(item, { cycleState: true })
  assert.equal(second.state, 'wip')
  assert.equal(second.currentPageId, 'test')
  assert.equal(second.stateName, 'Testing')
  assert.equal((await request('GET', events))[0].descriptionPreview, 'Suite is green')
  const third = await update(second, { cycleState: true })
  assert.equal(third.stateName, 'Shipped')
  const first = await update(third, { cycleState: true })
  assert.equal(first.stateName, 'Compiling')
  const selected = await update(first, { currentPageId: 'release' })
  const dropped = await update(selected, { state: 'wip' })
  assert.equal(dropped.currentPageId, 'build')
  assert.equal(dropped.stateName, 'Compiling')
  assert.deepEqual(dropped.descriptionPages, descriptionPages)

  const { items: [copy] } = await request('POST', events + '/batch', { action: 'copy', entries: [dropped] }, 201)
  assert.notEqual(copy.id, item.id)
  assert.deepEqual(copy.steps, steps)
  assert.equal(copy.currentPageId, 'build')
  assert.deepEqual(copy.descriptionPages, descriptionPages)
})

test('invalid workflows and stale updates after deletion keep saved notes associated with their steps', async t => {
  const { request, update } = await fixture(t)
  const item = await request('POST', events, { title: 'Review', start }, 201)
  const badWorkflows = [
    { currentPageId: 'missing' },
    { steps: [], descriptionPages: [] },
    { steps: [step(' ', 'wip')], descriptionPages: [page(' ')], currentPageId: ' ' },
    { steps: [step('x', 'invalid')], descriptionPages: [page('x')], currentPageId: 'x' },
    { steps: [step('x', 'todo'), step('x', 'done')], descriptionPages: [page('x'), page('x')], currentPageId: 'x' },
    { steps: [step('x', 'todo')], descriptionPages: [page('other')], currentPageId: 'x' },
  ]
  for (const bad of badWorkflows) await update(item, bad, 400)
  const revised = await update(item, {
    steps: [step('todo', 'todo'), step('done', 'done')],
    descriptionPages: [page('todo'), page('done', 'Result of review')],
    currentPageId: 'done',
  })
  const conflict = await update(item, { currentPageId: 'wip' }, 409)
  assert.equal(conflict.code, 'version_conflict')
  const latest = await request('GET', events + '/' + item.id)
  assert.deepEqual(latest, revised)
  assert.equal((await request('GET', events))[0].descriptionPreview, 'Result of review')
})

test('reordering workflow pages retains the active preview and does not affect another item with the same page IDs', async t => {
  const { request, update } = await fixture(t)
  const steps = [step('plan', 'todo'), step('build', 'wip'), step('ship', 'done')]
  const pages = [page('plan', 'Initial plan'), page('build', '# Building'), page('ship', 'Final notes')]
  const fields = { title: 'First', start, steps, currentPageId: 'build', descriptionPages: pages }
  const first = await request('POST', events, fields)
  const second = await request('POST', events, { ...fields, title: 'Second' })
  const reordered = await update(first, {
    steps: [steps[2], steps[1], steps[0]],
    descriptionPages: [pages[2], page('build', '**Still building**'), pages[0]],
  })
  const summaries = await request('GET', events)
  assert.deepEqual(summaries.map(item => item.descriptionPreview), ['Still building', 'Building'])
  assert.equal(summaries[0].currentPageId, 'build')
  assert.equal(summaries[0].modifiedAt, reordered.modifiedAt)
  assert.deepEqual((await request('GET', events + '/' + second.id)), second)
  const advanced = await update(reordered, { cycleState: true })
  assert.equal(advanced.currentPageId, 'plan')
  assert.equal((await request('GET', events))[0].descriptionPreview, 'Initial plan')
})

test('historical SQLite items project their notes and current custom state into workflow steps', async t => {
  const pages = [page('old-1', 'First draft'), page('old-2', '*Second* draft')]
  const old = [
    { id: 1, title: 'Prior notes', start, state: 'wip', stateName: 'Compiling', descriptionPages: pages },
    { id: 2, title: 'Prior hold', start, state: 'dead', stateName: 'Paused' },
  ]
  const { request } = await fixture(t, old)
  const [summary] = await request('GET', events)
  assert.equal(summary.descriptionPreview, 'Second draft')
  assert.equal(summary.currentPageId, 'old-2')
  assert.deepEqual(summary.steps.map(entry => entry.id), ['old-1', 'old-2'])
  assert.equal(summary.stateName, 'Compiling')
  assert.equal(Object.hasOwn(summary, 'descriptionPages'), false)
  const [hold, notes] = await request('POST', events + '/details', { ids: [2, 1] }, 200)
  assert.deepEqual(notes.descriptionPages, pages)
  assert.deepEqual(notes.steps, summary.steps)
  assert.equal(hold.state, 'dead')
  assert.deepEqual(hold.steps.find(entry => entry.id === hold.currentPageId), step(hold.currentPageId, 'dead', 'Paused'))
  assert.ok(hold.descriptionPages.every(entry => entry.markdown === ''))
})

test('the first note-only save preserves projected legacy steps, custom names and the active page', async t => {
  const { request, update } = await fixture(t, [
    { id: 1, title: 'Plan', start },
    { id: 2, title: 'Build', start, state: 'wip', stateName: 'Compiling', descriptionPages: [] },
  ])
  for (const id of [1, 2]) {
    const initial = await request('GET', events + '/' + id)
    const patch = { changes: [{ id: 'todo', before: '', after: { start: 0, end: 0, text: 'Initial notes' } }] }
    const saved = await update(initial, { pageEdits: patch })
    assert.deepEqual(saved.steps, initial.steps)
    assert.equal(saved.currentPageId, initial.currentPageId)
    assert.equal(saved.stateName, initial.stateName)
    assert.equal(saved.descriptionPages[0].markdown, 'Initial notes')
    const pages = saved.descriptionPages.map(page => page.id === 'done' ? { ...page, markdown: 'Later notes' } : page)
    const later = await update(saved, { descriptionPages: pages })
    assert.deepEqual(later.steps, initial.steps)
    assert.equal(later.currentPageId, initial.currentPageId)
    assert.deepEqual(later.descriptionPages, pages)
    const halted = await update(later, { state: 'dead', descriptionPages: pages.map(page => ({ ...page, markdown: 'Revised' })) })
    assert.equal(halted.state, 'dead')
    assert.deepEqual(halted.descriptionPages.map(page => page.markdown), ['Revised', 'Revised', 'Revised', ''])
  }
})
