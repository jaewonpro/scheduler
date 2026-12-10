import assert from 'node:assert/strict'
import test from 'node:test'
import { loadEditorData, loadItem, loadSummaries, loadTag, retainSummaries, setItemState } from '../src/items/events-api.js'

test('drafts use summaries and editors load only their selected detail', async t => {
  const item = { id: 7, title: 'Meeting' }
  const tag = { id: 'team', name: 'Team' }
  const fullItem = { ...item, descriptionPages: [{ id: 'notes', markdown: '**Notes**' }] }
  const fullTag = { ...tag, descriptionMarkdown: 'Group notes' }
  const records = {
    '/api/events': [item], '/api/tags': [tag], '/api/events/7': fullItem, '/api/tags/team': fullTag,
  }
  const urls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.cache, 'no-store')
    urls.push(url)
    return Response.json(records[url])
  })

  assert.deepEqual(await loadEditorData(), { items: [item], tags: [tag], item: null })
  assert.deepEqual(urls.splice(0), ['/api/events', '/api/tags'])
  assert.deepEqual(await loadEditorData(7), { items: [item], tags: [tag], item: fullItem })
  assert.deepEqual(urls.splice(0), ['/api/events', '/api/tags', '/api/events/7'])
  assert.deepEqual(await loadTag('team'), fullTag)
  assert.deepEqual(urls, ['/api/tags/team'])
})

test('a write during editor loading retries the detail and picker summaries together', async t => {
  let state = 'todo'
  let started, release
  const waiting = new Promise(resolve => { started = resolve })
  const gate = new Promise(resolve => { release = resolve })
  let tagReads = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'PATCH') {
      state = JSON.parse(options.body).state
      return Response.json({ id: 7, state })
    }
    if (url === '/api/tags') {
      if (++tagReads === 1) { started(); await gate }
      return Response.json([])
    }
    const summary = { id: 7, state }
    return Response.json(url === '/api/events' ? [summary] : { ...summary, descriptionPages: [] })
  })
  const loading = loadEditorData(7)
  await waiting
  await setItemState(7, 'done', undefined, 1)
  release()
  const { items, item } = await loading
  assert.equal(items[0].state, 'done')
  assert.equal(item.state, 'done')
  assert.equal(tagReads, 2)
})

test('missing details, summary responses, and superseded reads cannot populate an editor', async t => {
  t.mock.method(globalThis, 'fetch', async url => url.endsWith('/missing')
    ? Response.json({ error: 'Tag not found.' }, { status: 404 })
    : Response.json({ id: url.endsWith('/7') ? 7 : 'team' }))
  await assert.rejects(loadItem(7), /full item/)
  await assert.rejects(loadTag('team'), /full tag/)
  await assert.rejects(loadTag('missing'), { status: 404 })

  const controller = new AbortController()
  const loading = loadEditorData(7, controller.signal)
  controller.abort()
  await assert.rejects(loading, { name: 'AbortError' })
})

test('management and editor share complete summaries only while an owner remains', async t => {
  const urls = []
  let state = 'todo'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    urls.push(url)
    if (options.method === 'PATCH') state = JSON.parse(options.body).state
    if (url === '/api/tags') return Response.json([])
    const item = { id: 7, state }
    return Response.json(url === '/api/events' ? [item] : { ...item, descriptionPages: [] })
  })
  const management = new AbortController()
  const editor = new AbortController()
  t.after(() => { management.abort(); editor.abort() })
  retainSummaries(management.signal)
  retainSummaries(editor.signal)
  const [board, opened] = await Promise.all([loadSummaries(management.signal), loadEditorData(7, editor.signal)])
  assert.equal(board.items, opened.items)
  assert.deepEqual(urls.splice(0), ['/api/events', '/api/tags', '/api/events/7'])
  management.abort()
  assert.equal((await loadSummaries(editor.signal)).items, board.items)
  assert.deepEqual(urls.splice(0), [])
  await setItemState(7, 'done', undefined, 1)
  assert.equal((await loadEditorData(7, editor.signal)).items[0].state, 'done')
  assert.deepEqual(urls.splice(0), ['/api/events/7?view=summary', '/api/events', '/api/tags', '/api/events/7'])
  editor.abort()
  await loadEditorData()
  assert.deepEqual(urls, ['/api/events', '/api/tags'])
})

test('catalog requests survive one owner closing and abort when the last owner closes', async t => {
  let started
  const reading = new Promise(resolve => { started = resolve })
  const signals = []
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_, reject) => {
    signals.push(signal)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    started()
  }))
  const editor = new AbortController()
  const management = new AbortController()
  t.after(() => { editor.abort(); management.abort() })
  retainSummaries(editor.signal)
  retainSummaries(management.signal)
  const pending = loadSummaries(management.signal)
  await reading
  editor.abort()
  assert.equal(signals.length, 2)
  assert.ok(signals.every(signal => !signal.aborted))
  management.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.ok(signals.every(signal => signal.aborted))
})

test('a waiting shared read starts after every queued write and focus invalidates the result', async t => {
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const windowEvents = new EventTarget()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowEvents })
  const owner = new AbortController()
  t.after(() => {
    owner.abort()
    if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
    else delete globalThis.window
  })
  retainSummaries(owner.signal)
  let startWrite, finishWrite
  const started = new Promise(resolve => { startWrite = resolve })
  const gate = new Promise(resolve => { finishWrite = resolve })
  const reads = []
  let state = 'todo'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'PATCH') {
      const next = JSON.parse(options.body).state
      if (next === 'wip') { startWrite(); await gate }
      state = next
    } else {
      reads.push(url)
    }
    if (url === '/api/tags') return Response.json([])
    const item = { id: 7, state }
    return Response.json(url === '/api/events' ? [item] : { ...item, descriptionPages: [] })
  })
  const firstWrite = setItemState(7, 'wip', undefined, 1)
  const opening = loadEditorData(7, owner.signal)
  await started
  const secondWrite = setItemState(7, 'done', undefined, 2)
  finishWrite()
  await Promise.all([firstWrite, secondWrite])
  const { items, item } = await opening
  assert.equal(items[0].state, 'done')
  assert.equal(item.state, 'done')
  assert.deepEqual(reads.splice(0), ['/api/events', '/api/tags', '/api/events/7'])
  state = 'dead'
  windowEvents.dispatchEvent(new Event('focus'))
  assert.deepEqual(reads, [])
  assert.equal((await loadSummaries(owner.signal)).items[0].state, 'dead')
  assert.deepEqual(reads, ['/api/events', '/api/tags'])
})
