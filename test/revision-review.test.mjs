import assert from 'node:assert/strict'
import test from 'node:test'
import { buildRevisionReview } from '../src/editor/saving/revision-review.js'

const base = {
  id: 4, modifiedAt: 10, title: 'Build', parentId: null, tagIds: [], currentPageId: 'prepare',
  steps: [
    { id: 'prepare', state: 'wip', stateName: 'Compiling' },
    { id: 'test', state: 'wip', stateName: 'Testing' },
    { id: 'done', state: 'done', stateName: '' },
  ],
  descriptionPages: [
    { id: 'prepare', markdown: 'Build started' }, { id: 'test', markdown: 'Plan' }, { id: 'done', markdown: '' },
  ],
}

test('review merges calendar views independently, including changes to and from the default', () => {
  const all = { month: true, week: true, day: true }
  const local = { ...base, visibleIn: { ...all, week: false } }
  const latest = { ...base, visibleIn: { ...all, day: false } }
  const review = buildRevisionReview(base, local, latest)
  assert.deepEqual(review.conflicts, [])
  assert.deepEqual(review.resolve().visibleIn, { month: true, week: false, day: false })
  const hidden = { ...latest, visibleIn: { ...latest.visibleIn, month: false } }
  const restored = buildRevisionReview(latest, hidden, base)
  assert.deepEqual(restored.resolve().visibleIn, { ...all, month: false })
})

test('an independent note follows its page ID after a deletion on another client', () => {
  const local = structuredClone(base)
  local.descriptionPages[1].markdown = 'Passed!'
  const latest = structuredClone(base)
  latest.steps.shift()
  latest.descriptionPages.shift()
  latest.currentPageId = 'test'
  latest.title = 'Test run'
  latest.modifiedAt = 20
  const review = buildRevisionReview(base, local, latest)
  assert.deepEqual(review.conflicts, [])
  const merged = review.resolve()
  assert.equal(merged.modifiedAt, 20)
  assert.equal(merged.title, 'Test run')
  assert.deepEqual(merged.descriptionPages, [{ id: 'test', markdown: 'Passed!' }, { id: 'done', markdown: '' }])
  assert.equal(merged.stateName, 'Testing')
  assert.equal(latest.descriptionPages[0].markdown, 'Plan')
})

test('overlapping notes and independent edits to other pages are reconciled separately', () => {
  const local = structuredClone(base)
  const latest = structuredClone(base)
  local.descriptionPages[1].markdown = 'My result'
  latest.descriptionPages[1].markdown = 'Saved result'
  local.descriptionPages[0].markdown = 'Build complete'
  latest.descriptionPages[2].markdown = 'Released'
  const review = buildRevisionReview(base, local, latest)
  assert.deepEqual(review.conflicts.map(entry => entry.key), ['notes:test'])
  assert.throws(() => review.resolve(), /choose a version/i)
  for (const [choice, result] of [['mine', 'My result'], ['latest', 'Saved result']]) {
    const merged = review.resolve({ 'notes:test': choice })
    assert.deepEqual(merged.descriptionPages.map(p => p.markdown), ['Build complete', result, 'Released'])
  }
})

test('editing or selecting a removed page requires an explicit workflow choice', () => {
  const latest = structuredClone(base)
  latest.steps.splice(1, 1)
  latest.descriptionPages.splice(1, 1)
  for (const operation of ['edit', 'select']) {
    const local = structuredClone(base)
    if (operation === 'edit') local.descriptionPages[1].markdown = 'Important'
    else local.currentPageId = 'test'
    const review = buildRevisionReview(base, local, latest)
    assert.deepEqual(review.conflicts.map(entry => entry.key), ['workflow'])
    assert.ok(review.conflicts[0].mine.includes('Testing'))
    assert.deepEqual(review.resolve({ workflow: 'mine' }).steps, local.steps)
    assert.deepEqual(review.resolve({ workflow: 'latest' }).steps, latest.steps)
  }
})

test('tag edits keep unrelated fields and require a choice for concurrent changes', () => {
  const tag = { id: 't3', name: 'Dev', descriptionMarkdown: 'old', color: '#abc123', modifiedAt: 10 }
  const local = { ...tag, name: 'Build', descriptionMarkdown: 'my note' }
  const latest = { ...tag, name: 'Testing', color: '#dddddd', modifiedAt: 17 }
  const review = buildRevisionReview(tag, local, latest, 'tag')
  assert.deepEqual(review.conflicts, [{ key: 'name', label: 'Name', mine: 'Build', theirs: 'Testing' }])
  assert.deepEqual(review.resolve({ name: 'latest' }), { ...latest, descriptionMarkdown: 'my note' })
})
