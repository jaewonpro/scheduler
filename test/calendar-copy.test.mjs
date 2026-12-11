import assert from 'node:assert/strict'
import test from 'node:test'
import { createCalendarCopy } from '../src/calendar/copy.js'
import { decodeCalendarClipboard, encodeCalendarClipboard, shiftedEntries } from '../src/calendar/clipboard.js'
import { deleteItem, loadItemDetails } from '../src/items/events-api.js'

const origin = 'http://localhost:3000'
const summary = { id: 3, modifiedAt: 14, title: 'Meeting', start: '2026-12-09T09:00:00Z', end: null, descriptionPreview: 'Agenda' }
const pages = [{ id: 'one', markdown: '# Agenda' }, { id: 'two', markdown: '**Action items**' }]
const full = { ...summary, currentPageId: 'two', steps: [
  { id: 'one', state: 'todo', stateName: '' }, { id: 'two', state: 'wip', stateName: 'testing' },
], start: '2026-12-09T09:00:00.000Z', descriptionPages: pages, visibleIn: { month: false, week: true, day: false } }

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function replaceGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { value, configurable: true })
  t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key])
}

function transfer() {
  return { text: '', setData(type, text) { assert.equal(type, 'text/plain'); this.text = text } }
}

test('an immediate copy waits for complete selected records and writes detached Markdown pages', async t => {
  replaceGlobal(t, 'location', { origin })
  const response = deferred(), systemWrite = deferred(), notice = deferred()
  let contents, requested
  replaceGlobal(t, 'ClipboardItem', class { constructor(values) { this.values = values } })
  replaceGlobal(t, 'navigator', { clipboard: { write([item]) { contents = item.values['text/plain']; return systemWrite.promise } } })
  const copies = createCalendarCopy(ids => { requested = ids; return response.promise }, notice.resolve)
  const clipboard = transfer()
  const marker = copies.start([summary], clipboard)
  const immediatePaste = copies.read(clipboard.text)
  assert.equal(marker, clipboard.text)
  assert.deepEqual(requested, [3])
  assert.ok(contents instanceof Promise)
  let notified = false
  notice.promise.then(() => { notified = true })
  response.resolve([structuredClone(full)])
  const text = await immediatePaste
  assert.equal(text, await (await contents).text())
  assert.equal(notified, false)
  systemWrite.resolve()
  assert.equal(await notice.promise, 'Copied 1 item.')
  const payload = decodeCalendarClipboard(text, origin)
  const [item] = payload.records
  assert.deepEqual(item.descriptionPages, pages)
  assert.deepEqual(item.steps, full.steps)
  assert.deepEqual(shiftedEntries(payload, '2026-12-10')[0].visibleIn, full.visibleIn)
  assert.equal(item.currentPageId, 'two')
  assert.equal('modifiedAt' in item, false)
  assert.equal(item.end, null)
  assert.equal('descriptionPreview' in item, false)
})

test('a denied clipboard write supports immediate local paste and a synchronous Copy retry', async t => {
  replaceGlobal(t, 'location', { origin })
  replaceGlobal(t, 'ClipboardItem', class {})
  replaceGlobal(t, 'navigator', { clipboard: { async write() { throw new Error('Permission denied') } } })
  let reads = 0
  const notice = deferred()
  const copies = createCalendarCopy(async () => { reads++; return [full] }, notice.resolve)
  const clipboard = transfer()
  const local = copies.read(copies.start([summary], clipboard))
  assert.match(await notice.promise, /in this tab/)
  const expected = await local
  assert.equal(copies.start([summary], clipboard), expected)
  assert.equal(clipboard.text, expected)
  assert.equal(reads, 1)
})

test('a superseding copy discards the old response and missing or rescheduled items cannot produce a snapshot', async t => {
  replaceGlobal(t, 'location', { origin })
  replaceGlobal(t, 'navigator', {})
  const first = deferred(), second = deferred()
  const messages = []
  const copies = createCalendarCopy(ids => ids[0] === 3 ? first.promise : second.promise, (...args) => messages.push(args))
  const clipboard = transfer()
  const a = copies.start([summary], clipboard)
  const earlyPaste = copies.read(a)
  const b = copies.start([{ ...summary, id: 4 }], clipboard)
  assert.equal(copies.read(a), undefined)
  first.resolve([full])
  await assert.rejects(earlyPaste, { name: 'AbortError' })
  second.reject(new Error('A selected item no longer exists.'))
  await assert.rejects(copies.read(b), /no longer exists/)
  await Promise.resolve()
  assert.deepEqual(messages, [['A selected item no longer exists.', 'error']])

  const changed = createCalendarCopy(async () => [{ ...full, end: '2026-12-09T10:00:00Z' }], () => {})
  const marker = changed.start([summary], clipboard)
  await assert.rejects(changed.read(marker), /has changed/)
})

test('new cuts require a start and old due-only clipboard text remains recognizable', () => {
  const record = { id: 1, modifiedAt: 18, start: summary.start, end: null }
  const text = encodeCalendarClipboard('cut', [record], 'token', origin)
  assert.deepEqual(decodeCalendarClipboard(text, origin).records, [record])
  const unversioned = text.replace('"modifiedAt":18,', '')
  assert.throws(() => shiftedEntries(decodeCalendarClipboard(unversioned, origin), new Date()), /[Cc]ut the items again/)
  const legacy = { id: 1, start: null, end: summary.start }
  const legacyText = text.replace(JSON.stringify(record), JSON.stringify(legacy))
  assert.deepEqual(decodeCalendarClipboard(legacyText, origin).records, [legacy])
  assert.throws(() => encodeCalendarClipboard('cut', [legacy], 'token', origin), /start date for item #1/)
  assert.throws(() => encodeCalendarClipboard('cut', [{ id: 1, start: null, end: null }], 'token', origin))
})

test('an immediately queued deletion waits until the detail request captures the copied data', async t => {
  const response = deferred(), requested = deferred(), calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([url, options.method])
    if (url.endsWith('/details')) {
      assert.deepEqual(JSON.parse(options.body), { ids: [3] })
      requested.resolve()
      await response.promise
      return Response.json([full])
    }
    return new Response(null, { status: 204 })
  })
  const snapshot = loadItemDetails([3])
  const deletion = deleteItem(3, undefined, summary.modifiedAt)
  await requested.promise
  assert.deepEqual(calls, [['/api/events/details', 'POST']])
  response.resolve()
  assert.deepEqual(await snapshot, [full])
  await deletion
  assert.deepEqual(calls, [['/api/events/details', 'POST'], ['/api/events/3?expectedModifiedAt=14', 'DELETE']])
})
