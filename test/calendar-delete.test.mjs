import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { createTestViteServer } from '../test-support/vite-server.mjs'

let createCalendarCommands
before(async t => {
  const vite = await createTestViteServer(t, {
    configFile: false, plugins: [svelte()],
    server: { middlewareMode: true, hmr: false, watch: null },
  })
  const commands = await vite.ssrLoadModule('/src/calendar/commands.svelte.js')
  createCalendarCommands = commands.createCalendarCommands
})

const deleteKey = { key: 'Delete', preventDefault() {} }

test('canceling Delete or changing the selection during confirmation sends no request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected request') })
  const selection = { ids: [7], canUseShortcuts: () => true }
  const item = { id: 7, title: 'Deep work', modifiedAt: 10 }
  const answer = Promise.withResolvers()
  let prompts = 0
  const commands = createCalendarCommands(selection, () => [item], assert.fail, assert.fail, prompt => {
    prompts++
    assert.equal(prompt.title, item.title)
    return prompts === 1 ? false : answer.promise
  })
  await commands.keydown(deleteKey)
  const pending = commands.keydown(deleteKey)
  await commands.keydown(deleteKey)
  selection.ids = []
  answer.resolve(true)
  await pending
  assert.equal(prompts, 2)
  assert.equal(fetch.mock.callCount(), 0)
})

test('parent deletion requires both confirmations and uses the originally displayed versions', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body)
    requests.push(body)
    if (body.orphanChildren) return Response.json({ items: [] })
    return Response.json({ code: 'has_children', childCount: 2, confirmationToken: 'links' }, { status: 409 })
  })
  const item = { id: 7, title: 'Deep work', modifiedAt: 10 }
  const selection = { ids: [7], canUseShortcuts: () => true }
  let approveOrphans = false
  const removed = []
  const commands = createCalendarCommands(selection, () => [item], (_, ids) => removed.push(...ids), () => {}, prompt => {
    if (prompt.childCount === undefined) {
      item.modifiedAt++ // A refresh can finish while the initial dialog is open.
      return true
    }
    assert.equal(prompt.childCount, 2)
    return approveOrphans
  })
  await commands.keydown(deleteKey)
  assert.equal(requests.length, 1)
  assert.deepEqual(removed, [])

  approveOrphans = true
  await commands.keydown(deleteKey)
  assert.deepEqual(removed, [7])
  assert.deepEqual(requests.map(body => body.expectedVersions), [{ 7: 10 }, { 7: 11 }, { 7: 11 }])
  assert.deepEqual(requests.map(body => body.orphanChildren), [undefined, undefined, 'links'])
})
