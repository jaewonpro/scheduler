import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'
import {
  deleteItem, deleteTag, loadItem, saveEventPosition, saveItem, saveTag, setItemPage, setItemState,
} from '../src/items/events-api.js'
import { parentChoices } from '../src/editor/fields/parent-choices.js'
import { makeDraft } from '../src/items/item-model.js'

test('the editor saves visibility on creation and sends only changes to existing items', async t => {
  const draft = { ...makeDraft(), title: 'Review' }
  const all = { month: true, week: true, day: true }
  assert.deepEqual(draft.visibleIn, all)
  draft.visibleIn.month = false
  assert.deepEqual(makeDraft().visibleIn, all)
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json({ ...draft, id: 7, modifiedAt: 17 })
  })

  const saved = await saveItem(draft)
  assert.deepEqual(requests.pop().visibleIn, draft.visibleIn)
  await saveItem({ ...saved, title: 'Reviewed' }, saved)
  assert.deepEqual(requests.pop(), { title: 'Reviewed', expectedModifiedAt: 17 })
  await saveItem({ ...saved, visibleIn: all }, saved)
  assert.deepEqual(requests.pop(), { visibleIn: all, expectedModifiedAt: 17 })

  const { visibleIn, ...legacy } = saved
  assert.equal(await saveItem({ ...legacy, visibleIn: all }, legacy), legacy)
  await saveItem({ ...legacy, visibleIn }, legacy)
  assert.deepEqual(requests, [{ visibleIn, expectedModifiedAt: 17 }])
})

test('a stale editor cannot overwrite a board transition, and a fresh editor can select a named step', async t => {
  await useEventsApi(t)
  const draft = makeDraft()
  const wip = draft.steps.find(step => step.state === 'wip')
  wip.stateName = 'compiling'
  const original = await saveItem({ ...draft, title: 'Build' })
  const moved = await setItemState(original.id, 'done', undefined, original.modifiedAt)
  assert.equal(moved.state, 'done')
  assert.equal(await saveItem(structuredClone(original), original), original)
  await assert.rejects(saveItem({ ...original, title: 'Build package' }, original), {
    status: 409, code: 'version_conflict', modifiedAt: moved.modifiedAt,
  })

  const latest = await loadItem(original.id)
  const saved = await saveItem({ ...latest, title: 'Build package' }, latest)
  assert.equal(saved.currentPageId, moved.currentPageId)
  const selected = await setItemPage(saved.id, wip.id, saved.modifiedAt)
  assert.equal(selected.stateName, 'compiling')
  assert.equal(selected.state, 'wip')
})

test('parent assignments keep the current category unless the editor chooses another', async t => {
  const original = { ...makeDraft(), id: 7, modifiedAt: 17, title: 'Build', tagIds: ['engineering', 'urgent'] }
  const parent = { id: 8, tagIds: ['research', 'notes'] }
  const context = {
    items: [parent],
    tags: [
      { id: 'engineering', isGroup: true }, { id: 'research', isGroup: true },
      { id: 'urgent', isGroup: false }, { id: 'notes', isGroup: false },
    ],
  }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json({})
  })

  const reparented = { ...original, parentId: parent.id }
  await saveItem(reparented, original, context)
  assert.deepEqual(requests.pop(), { parentId: 8, expectedModifiedAt: 17 })

  const ungrouped = { ...original, tagIds: ['urgent'] }
  await saveItem({ ...ungrouped, parentId: parent.id, tagIds: ['urgent', 'research'] }, ungrouped, context)
  assert.deepEqual(requests.pop(), { parentId: 8, expectedModifiedAt: 17 })
  // Clearing the inherited category yields the original tags, but it is still an explicit choice.
  await saveItem({ ...ungrouped, parentId: parent.id }, ungrouped, context)
  assert.deepEqual(requests.pop(), { parentId: 8, expectedModifiedAt: 17, tagEdits: { add: [], remove: [] } })
  await saveItem({ ...reparented, tagIds: ['urgent', 'research'] }, original, context)
  assert.deepEqual(requests.pop(), { parentId: 8, expectedModifiedAt: 17, tagEdits: { add: ['research'], remove: ['engineering'] } })
  await saveItem({ ...reparented, tagIds: [] }, original, context)
  assert.deepEqual(requests.pop(), { parentId: 8, expectedModifiedAt: 17, tagEdits: { add: [], remove: ['engineering', 'urgent'] } })

  await saveItem({ ...reparented, title: 'Build package' }, reparented, context)
  assert.deepEqual(requests.pop(), { title: 'Build package', expectedModifiedAt: 17 })

  const child = { ...makeDraft(), title: 'New child', parentId: parent.id }
  await saveItem({ ...child, tagIds: ['research'] }, undefined, context)
  assert.equal('tagIds' in requests.pop(), false)
  await saveItem(child, undefined, context)
  assert.deepEqual(requests.pop().tagIds, [])
})

test('tag edits send the changed fields and deletes use the version the user saw', async t => {
  const tag = { id: 't1', modifiedAt: 27, name: 'Design', color: '#fff', descriptionMarkdown: 'Original' }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, { method, body }) => {
    calls.push({ url, method, data: body && JSON.parse(body) })
    if (method === 'DELETE') return new Response(null, { status: 204 })
    return Response.json({ ...tag, name: 'UX', modifiedAt: 28 })
  })
  assert.equal(await saveTag({ ...tag }, tag), tag)
  const edited = await saveTag({ ...tag, name: 'UX' }, tag)
  assert.deepEqual(calls.shift(), {
    url: '/api/tags/t1', method: 'PATCH', data: { name: 'UX', expectedModifiedAt: 27 },
  })
  await deleteTag(tag.id, edited.modifiedAt)
  await deleteItem(42, 'links A+B', 83)
  assert.equal(calls.length, 2)
  const [dropTag, dropItem] = calls
  assert.equal(dropTag.method, 'DELETE')
  assert.equal(dropTag.url, '/api/tags/t1?expectedModifiedAt=28')
  assert.equal(dropItem.method, 'DELETE')
  const itemUrl = new URL(dropItem.url, 'http://localhost')
  assert.equal(itemUrl.pathname, '/api/events/42')
  assert.equal(itemUrl.searchParams.get('expectedModifiedAt'), '83')
  assert.equal(itemUrl.searchParams.get('orphanChildren'), 'links A+B')
})

async function useEventsApi(t, tags = []) {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-editor-save-'))
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, { tags })
  const handle = apiMiddleware(dbFile)
  t.after(async () => {
    await handle.close()
    await rm(dir, { recursive: true, force: true })
  })
  t.mock.method(globalThis, 'fetch', async (url, { body, method = 'GET', headers } = {}) => {
    const request = Readable.from(body ? [Buffer.from(body)] : [])
    Object.assign(request, { url, method, socket: {}, headers: { 'content-type': headers?.['Content-Type'] } })
    let response
    const outgoing = {
      statusCode: 200, setHeader() {},
      end: data => { response = new Response(data, { status: outgoing.statusCode, headers: { 'Content-Type': 'application/json' } }) },
    }
    await handle(request, outgoing)
    return response
  })
}

test('tag edits stale after a timeline move can be reapplied to the moved item', async t => {
  const tags = ['a', 'b', 'c', 'old', 'added', 'also-added'].map((id, index) => ({ id, name: id, isGroup: index < 3 }))
  await useEventsApi(t, tags)
  const start = new Date('2026-12-10T10:00Z')
  const end = new Date('2026-12-10T11:00Z')
  const draft = makeDraft(new Date('2026-12-09T08:00Z'), new Date('2026-12-09T09:00Z'))
  const original = await saveItem({ ...draft, title: 'Review', tagIds: ['a', 'old'] })
  const moved = await saveEventPosition({ id: original.id, start, end, extendedProps: { item: original } }, { id: 'a' }, { id: 'b' })
  await assert.rejects(saveItem({ ...original, tagIds: ['a', 'also-added'] }, original), {
    code: 'version_conflict', modifiedAt: moved.modifiedAt,
  })
  const latest = await loadItem(original.id)
  const tagged = await saveItem({ ...latest, tagIds: ['b', 'also-added'] }, latest)
  const saved = await saveItem({ ...tagged, tagIds: [...tagged.tagIds, 'added'] }, tagged)
  assert.deepEqual(saved.tagIds, ['b', 'also-added', 'added'])
  assert.equal(saved.start, start.toISOString())
  assert.equal(saved.end, end.toISOString())

  await assert.rejects(saveItem({ ...original, tagIds: ['c', 'old'], title: 'Changed' }, original), {
    code: 'version_conflict', modifiedAt: saved.modifiedAt,
  })
  assert.deepEqual(await loadItem(saved.id), saved)
})

test('adding an ordinary tag while assigning a parent uses the current category', async t => {
  const tags = ['a', 'b', 'other'].map((id, index) => ({ id, name: id, isGroup: index !== 2 }))
  await useEventsApi(t, tags)
  const parent = await saveItem({ ...makeDraft(), title: 'Parent', tagIds: ['a'] })
  const child = await saveItem({ ...makeDraft(), title: 'Child' })
  const latestChild = await saveItem({ ...child, tagIds: ['b'] }, child)
  const saved = await saveItem({ ...latestChild, parentId: parent.id, tagIds: ['b', 'other'] }, latestChild, { items: [parent], tags })
  assert.deepEqual(saved.tagIds, ['b', 'other'])
  assert.equal(saved.parentId, parent.id)
})

test('a stale edit to another page fails and can be reconciled by its stable page ID', async t => {
  await useEventsApi(t)
  const descriptionPages = [{ id: 'p1', markdown: 'One' }, { id: 'p2', markdown: 'Two' }]
  const steps = [{ id: 'p1', state: 'todo', stateName: '' }, { id: 'p2', state: 'wip', stateName: 'reviewing' }]
  const original = await saveItem({ ...makeDraft(), title: 'Review', steps, currentPageId: 'p2', descriptionPages })
  const firstEdit = { id: 'p1', markdown: '**First**' }
  const secondEdit = { id: 'p2', markdown: '**Second**' }
  const first = await saveItem({ ...original, descriptionPages: [firstEdit, descriptionPages[1]] }, original)
  await assert.rejects(saveItem({ ...original, descriptionPages: [descriptionPages[0], secondEdit] }, original), {
    code: 'version_conflict', modifiedAt: first.modifiedAt,
  })
  const reconciled = first.descriptionPages.map(page => page.id === secondEdit.id ? secondEdit : page)
  const saved = await saveItem({ ...first, descriptionPages: reconciled }, first)
  assert.deepEqual(saved.descriptionPages, [firstEdit, secondEdit])
  await assert.rejects(saveItem({ ...original, title: 'Unsaved', steps: [steps[1]], descriptionPages: [descriptionPages[1]] }, original), {
    code: 'version_conflict', modifiedAt: saved.modifiedAt,
  })
  assert.deepEqual(await loadItem(saved.id), saved)
  const partial = await saveItem({ id: saved.id, title: 'Renamed' }, saved)
  assert.deepEqual(partial.descriptionPages, [firstEdit, secondEdit])
  const removed = await saveItem({ ...partial, steps: [steps[0]], currentPageId: steps[0].id, descriptionPages: [firstEdit] }, partial)
  assert.equal(removed.state, 'todo')
  assert.deepEqual(removed.descriptionPages, [firstEdit])
})

test('large page replacements preserve conflict detection and the submitted data limit', async t => {
  await useEventsApi(t)
  const limit = 2 * 1024 * 1024
  const length = Math.ceil(1.3 * 1024 * 1024)
  const page = markdown => [{ id: 'notes', markdown }]
  const draft = {
    ...makeDraft(), title: 'Notes', steps: [{ id: 'notes', state: 'todo', stateName: '' }],
    currentPageId: 'notes', descriptionPages: page('A'.repeat(length)),
  }
  const original = await saveItem(draft)
  const replacement = page('B'.repeat(length))
  const saved = await saveItem({ ...original, descriptionPages: replacement }, original)
  assert.deepEqual(saved.descriptionPages, replacement)

  await assert.rejects(saveItem({ ...original, title: 'Stale', descriptionPages: page('C'.repeat(length)) }, original), {
    status: 409, code: 'version_conflict', modifiedAt: saved.modifiedAt,
  })
  const oversized = 'X'.repeat(limit + 1)
  await assert.rejects(saveItem({ ...saved, descriptionPages: page(oversized) }, saved), {
    status: 413, message: /too large/i,
  })
  await assert.rejects(saveItem({ ...saved, title: oversized }, saved), { status: 413, message: /too large/i })
  assert.deepEqual(await loadItem(saved.id), saved)
})

test('parent choices exclude the edited subtree, orphans, and cyclic ancestry', () => {
  const items = [
    { id: 1 }, { id: 2, parentId: 1 }, { id: 3, parentId: 2 }, { id: 4, parentId: 1 },
    { id: 5, parentId: 6 }, { id: 6, parentId: 5 }, { id: 7, parentId: 6 },
    { id: 8, parentId: 99 }, { id: 9, parentId: 8 }, { id: 10, parentId: 10 },
  ]
  assert.deepEqual(parentChoices(items, 1).map(item => item.id), [])
  assert.deepEqual(parentChoices(items, 2).map(item => item.id), [1, 4])
  assert.deepEqual(parentChoices(items).map(item => item.id), [1, 2, 3, 4])
})
