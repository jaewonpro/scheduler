import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeDescriptionEdits } from '../server/items/descriptions/edits.mjs'
import { descriptionEdits } from '../src/items/description-edits.js'

const page = (id, markdown) => ({ id, markdown })
const first = page('first', 'First page')
const second = page('second', 'Second page')
const third = page('third', 'Third page')
const base = [first, second]

test('merges edits to different pages and preserves the latest order', () => {
  const latest = [third, page('second', 'Updated by another editor'), first]
  const edited = page('first', 'First 📝 page')
  const patch = descriptionEdits(base, [edited, second])
  assert.equal(patch.changes.length, 1)
  assert.equal(patch.order, undefined)
  const saved = [third, latest[1], edited]
  assert.deepEqual(mergeDescriptionEdits(latest, patch), saved)
  assert.deepEqual(mergeDescriptionEdits(saved, patch), saved)
  assert.deepEqual(mergeDescriptionEdits([first], patch), [edited])
})

test('detects changes to the edited page, including deletion', () => {
  const patch = descriptionEdits(base, [page('first', ''), second])
  for (const current of [[page('first', 'A different edit'), second], [second]]) {
    assert.throws(() => mergeDescriptionEdits(current, patch), { status: 409 })
  }
})

test('line endings alone do not cause a conflict, but changed Markdown still does', () => {
  const before = page('first', 'Intro\r\n\r\nKeep  \r\nNext')
  const after = page('first', 'Intro\r\n\r\nKeep  \r\nNew text')
  const patch = descriptionEdits([before], [after])
  for (const latest of ['Intro\n\nKeep  \nNext', 'Intro\n\nKeep  \nNew text']) {
    assert.deepEqual(mergeDescriptionEdits([page('first', latest)], patch), [after])
  }
  assert.throws(() => mergeDescriptionEdits([page('first', 'Intro\n\nKeep\nNext')], patch), { status: 409 })
})

test('adding, moving, and removing pages retains independent text edits', () => {
  const latest = page('second', 'Notes added later')
  const patch = descriptionEdits(base, [third, second])
  assert.deepEqual(mergeDescriptionEdits([first, latest], patch), [third, latest])
  assert.deepEqual(mergeDescriptionEdits([third, latest], patch), [third, latest])
  assert.throws(() => mergeDescriptionEdits([page('first', 'Recently edited'), latest], patch), { status: 409 })
  assert.throws(() => mergeDescriptionEdits([first, latest, page('new', 'Added later')], patch), { status: 409 })
  assert.deepEqual(mergeDescriptionEdits([first, latest], descriptionEdits(base, [second, first])), [latest, first])
})

test('rejects invalid page operations and incomplete orders', () => {
  for (const patch of [
    { changes: [{ id: 'first', before: 'First page', after: { start: 1, end: 0, text: 'x' } }] },
    { changes: [{ id: 'third', before: null, after: 'Third' }] },
    { changes: [], order: { before: ['first', 'second'], after: ['first'] } },
  ]) assert.throws(() => mergeDescriptionEdits(base, patch), { status: 400 })
})
