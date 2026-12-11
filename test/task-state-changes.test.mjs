import assert from 'node:assert/strict'
import test from 'node:test'
import { createTaskStateChanges } from '../src/management/tasks/task-state-changes.js'

const steps = [
  { id: 'plan', state: 'todo', stateName: '' },
  { id: 'compile', state: 'wip', stateName: 'Compiling' },
  { id: 'test', state: 'wip', stateName: 'Testing' },
  { id: 'ship', state: 'done', stateName: '' },
]

function item(id, currentPageId = 'plan', modifiedAt = 1000) {
  return { id, steps, currentPageId, modifiedAt }
}

function memoryStorage() {
  const records = new Map()
  return {
    get length() { return records.size },
    key(index) { return [...records.keys()][index] ?? null },
    getItem(key) { return records.get(key) ?? null },
    setItem(key, value) { records.set(key, value) },
    removeItem(key) { records.delete(key) },
  }
}

function setup(t, save = async () => {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100 })
  const storage = memoryStorage()
  const writes = []
  const badges = new Map()
  const errors = []
  const queue = createTaskStateChanges({
    storage,
    save(...args) {
      writes.push(args)
      return save(...args)
    },
    preview(id, step) {
      if (step === null) badges.delete(id)
      else badges.set(id, step)
    },
    failed(id, error) { errors.push([id, error]) },
  })
  return { queue, writes, badges, errors, storage, clock: t.mock.timers }
}

test('rapid clicks preview each named workflow step and save its ID two seconds after the latest click', async t => {
  const { queue, writes, badges, clock } = setup(t)
  queue.cycle(item(1))
  queue.cycle(item(2, 'ship', 2000))
  assert.deepEqual([...badges], [[1, steps[1]], [2, steps[0]]])
  clock.tick(1500)
  queue.cycle(item(1))
  assert.deepEqual(badges.get(1), steps[2])
  clock.tick(499)
  assert.deepEqual(writes, [])
  clock.tick(1)
  assert.deepEqual(writes, [[2, 'plan', 2000]])
  await queue.flush(2)
  assert.deepEqual([...badges], [[1, steps[2]]])
  clock.tick(1499)
  assert.equal(writes.length, 1)
  clock.tick(1)
  assert.deepEqual(writes, [[2, 'plan', 2000], [1, 'test', 1000]])
  await queue.flush(1)
  assert.equal(badges.size, 0)
})

test('navigation flushes all pending writes immediately and reuses requests already in flight', async t => {
  const response = Promise.withResolvers()
  const { queue, writes, badges, clock } = setup(t, () => response.promise)
  queue.cycle(item(1))
  queue.cycle(item(2, 'ship'))
  const first = queue.flush(1)
  const all = queue.flushAll()
  assert.deepEqual(writes, [[1, 'compile', 1000], [2, 'plan', 1000]])
  assert.equal(queue.flush(1), first)
  queue.cycle(item(1))
  assert.deepEqual(badges.get(1), steps[1])
  clock.tick(2000)
  assert.equal(writes.length, 2)
  response.resolve()
  await all
  assert.equal(badges.size, 0)
  assert.deepEqual(await queue.flushAll(), [])
})

test('disconnect cancels delayed state changes without replaying them or interrupting a save in flight', async t => {
  const response = Promise.withResolvers()
  const { queue, writes, badges, storage, clock } = setup(t, () => response.promise)
  queue.cycle(item(1))
  queue.cycle(item(2))
  queue.cycle(item(3))
  const active = queue.flush(1)

  assert.equal(queue.cancelPending(), 2)
  assert.equal(queue.cancelPending(), 0)
  assert.deepEqual([...badges], [[1, steps[1]]])
  assert.equal(storage.length, 1)
  assert.equal(queue.flush(1), active)
  clock.tick(2000)
  const saved = item(1, 'compile', 1001)
  response.resolve(saved)
  assert.deepEqual(await active, { saved, previousModifiedAt: 1000 })
  assert.equal(badges.size, 0)
  assert.equal(storage.length, 0)

  queue.restore()
  await queue.flushAll()
  assert.deepEqual(writes, [[1, 'compile', 1000]])
})

test('a failed save removes the preview, reports the failure and allows another click against fresh data', async t => {
  const error = Object.assign(new Error('Changed elsewhere'), { status: 409 })
  const { queue, writes, badges, errors, clock } = setup(t, () => Promise.reject(error))
  queue.cycle(item(7, 'compile', 1500))
  clock.tick(2000)
  assert.deepEqual(badges.get(7), steps[2])
  await queue.flush(7)
  assert.deepEqual(errors, [[7, error]])
  assert.equal(badges.size, 0)
  queue.cycle(item(7, 'ship', 1501))
  assert.deepEqual(badges.get(7), steps[0])
  await queue.flush(7)
  assert.deepEqual(writes, [[7, 'test', 1500], [7, 'plan', 1501]])
})

test('cycling back to the original page cancels the delayed write and keeps its custom name', async t => {
  const { queue, badges, writes, storage, clock } = setup(t)
  const original = item(1, 'test')
  for (let click = 0; click < steps.length; click++) queue.cycle(original)
  assert.equal(badges.size, 0)
  assert.equal(storage.length, 0)
  clock.tick(2000)
  await queue.flushAll()
  assert.deepEqual(writes, [])
})

test('reopening restores the named page preview and saves against the original version after the remaining delay', async t => {
  const storage = memoryStorage()
  const badges = new Map()
  const writes = []
  const options = {
    storage, preview: (id, step) => badges.set(id, step), failed: assert.fail,
    save: (...args) => writes.push(args),
  }
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100 })
  const original = createTaskStateChanges(options)
  original.cycle(item(1))
  t.mock.timers.tick(100)
  original.cycle(item(1))
  assert.equal(storage.length, 1)

  // Only the first tab's local storage survives navigation.
  t.mock.timers.reset()
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1100 })
  const reopened = createTaskStateChanges(options)
  reopened.restore()
  assert.deepEqual(badges.get(1), steps[2])
  t.mock.timers.tick(1099)
  assert.deepEqual(writes, [])
  t.mock.timers.tick(1)
  await reopened.flush(1)
  assert.deepEqual(writes, [[1, 'test', 1000]])
  assert.equal(storage.length, 0)
})

test('a recovered tab can continue a burst without an older timer replaying over it', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const storage = memoryStorage()
  const writes = []
  const options = { storage, preview() {}, failed: assert.fail, save: (...args) => writes.push(args) }
  const oldTab = createTaskStateChanges(options)
  oldTab.cycle(item(3, 'compile'))
  const reopened = createTaskStateChanges(options)
  reopened.restore()
  reopened.cycle(item(3, 'compile'))
  await oldTab.flushAll()
  assert.equal(writes.length, 0)
  assert.equal(storage.length, 1)
  await reopened.flushAll()
  assert.deepEqual(writes, [[3, 'ship', 1000]])
  assert.equal(storage.length, 0)
})

test('a write interrupted by page exit replays its exact page and version, and a rejection clears the stale intent', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const storage = memoryStorage()
  const options = { storage, preview() {}, failed: assert.fail }
  const interrupted = createTaskStateChanges({
    ...options, leaving: () => true, save: () => Promise.reject(new TypeError('Load interrupted')),
  })
  interrupted.cycle(item(4, 'compile', 987))
  await interrupted.flushAll()
  assert.equal(storage.length, 1)
  const errors = []
  const conflict = Object.assign(new Error('Item changed'), { status: 409 })
  const attempts = []
  const replay = createTaskStateChanges({
    ...options,
    save: (...args) => { attempts.push(args); return Promise.reject(conflict) },
    failed: (id, error) => errors.push([id, error]),
  })
  replay.restore()
  assert.deepEqual(attempts, [[4, 'test', 987]])
  replay.cycle(item(4, 'compile', 988))
  await replay.flushAll()
  assert.deepEqual(errors, [[4, conflict]])
  assert.equal(storage.length, 0)
})

test('pre-upgrade pending state changes without a page ID and version are discarded', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const storage = memoryStorage()
  storage.setItem('calendar.tasks.pendingState.1', JSON.stringify({
    state: 'done', expected: { state: 'wip', stateName: 'Compile' }, due: 0,
  }))
  const queue = createTaskStateChanges({ storage, save: assert.fail, preview: assert.fail, failed: assert.fail })
  queue.restore()
  await queue.flushAll()
  assert.equal(storage.length, 0)
})
