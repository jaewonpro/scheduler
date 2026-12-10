import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createAutosave } from '../src/editor/saving/autosave.js'

function setup(t, save = async () => true) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  const writes = t.mock.fn(save)
  const indicators = []
  const editor = createAutosave({ save: writes, onPending: active => indicators.push(active) })
  const count = () => writes.mock.callCount()
  async function advance(ms) {
    t.mock.timers.tick(ms)
    await setImmediate()
  }
  return { editor, indicators, count, advance }
}

test('each edit resets the two-second window and the same indicator covers waiting and saving', async t => {
  const response = Promise.withResolvers()
  const { editor, indicators, count, advance } = setup(t, () => response.promise)
  assert.equal(await editor.flush(), true)
  editor.changed()
  await advance(1500)
  editor.changed()
  await advance(1999)
  assert.equal(count(), 0)
  await advance(1)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true])
  response.resolve(true)
  assert.equal(await editor.flush(), true)
  await advance(2000)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true, false])
})

test('navigation flushes immediately, joins active writes, and drains later edits once', async t => {
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const responses = [first, second]
  const { editor, count, advance } = setup(t, () => responses.shift().promise)
  editor.changed()
  const leave = editor.flush()
  const switchItem = editor.flush()
  await advance(0)
  assert.equal(count(), 1)
  editor.changed()
  first.resolve(true)
  await advance(0)
  assert.equal(count(), 2)
  second.resolve(true)
  assert.deepEqual(await Promise.all([leave, switchItem]), [true, true])
  await advance(2000)
  assert.equal(count(), 2)
})

test('edits during a long write keep their own inactivity deadline', async t => {
  const first = Promise.withResolvers()
  const { editor, indicators, count, advance } = setup(t, () => first.promise)
  editor.changed()
  await advance(2000)
  editor.changed()
  await advance(1000)
  first.resolve(true)
  await advance(999)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true])
  await advance(1)
  assert.equal(count(), 2)
  assert.deepEqual(indicators, [true, false])
})

test('failure retains the draft without an automatic retry loop', async t => {
  let result = false
  const { editor, indicators, count, advance } = setup(t, () => result)
  editor.changed()
  await advance(2000)
  await advance(30000)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true, false])
  assert.equal(await editor.flush(), false)
  result = true
  editor.changed()
  await advance(2000)
  assert.equal(count(), 3)
  assert.equal(await editor.flush(), true)
  assert.equal(count(), 3)
})

test('a paused editor retains edits for a resumed timer or an explicit flush', async t => {
  const { editor, indicators, count, advance } = setup(t)
  editor.pause()
  assert.deepEqual(indicators, [])
  editor.changed()
  await advance(2500)
  assert.equal(count(), 0)
  assert.deepEqual(indicators, [true])
  editor.resume()
  await advance(1999)
  assert.equal(count(), 0)
  assert.deepEqual(indicators, [true])
  await advance(1)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true, false])
  editor.changed()
  editor.pause()
  assert.equal(await editor.flush(), true)
  editor.resume()
  await advance(2000)
  assert.equal(count(), 2)
})

test('returning from a picker leaves a failed draft idle until a new edit or explicit retry', async t => {
  const { editor, indicators, count, advance } = setup(t, () => false)
  editor.changed()
  await advance(2000)
  editor.pause()
  editor.resume()
  await advance(3000)
  assert.equal(count(), 1)
  assert.deepEqual(indicators, [true, false])
  assert.equal(await editor.flush(), false)
  assert.equal(count(), 2)
  editor.pause()
  editor.changed()
  editor.resume()
  await advance(2000)
  assert.equal(count(), 3)
})

test('disposing a form cancels its timer and suppresses later writes', async t => {
  const { editor, indicators, count, advance } = setup(t)
  editor.changed()
  editor.dispose()
  editor.changed()
  assert.equal(await editor.flush(), false)
  await advance(2500)
  assert.equal(count(), 0)
  assert.deepEqual(indicators, [true, false])
})
