import assert from 'node:assert/strict'
import test from 'node:test'
import { createDraftCreation, deleteItem, loadItem, saveItem, saveTag } from '../src/items/events-api.js'
import { makeDraft } from '../src/items/item-model.js'

test('retrying a lost item creation replays the original request and patches subsequent edits', async t => {
  const draft = { ...makeDraft(), title: 'Plan', parentId: 5, tagIds: ['design'] }
  const options = { creation: createDraftCreation(), items: [{ id: 5, tagIds: ['design'] }], tags: [{ id: 'design', isGroup: true }] }
  const created = { ...draft, id: 7, tagIds: ['design', 'inherited'], modifiedAt: 20 }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    calls.push({ url, ...request })
    if (calls.length === 1) throw new TypeError('Response lost')
    if (request.method === 'POST') return Response.json(created, { status: 201 })
    return Response.json({ ...created, title: 'Revised', modifiedAt: 21 })
  })

  await assert.rejects(saveItem(draft, null, options), /Response lost/)
  const saved = await saveItem({ ...draft, title: 'Revised' }, null, options)
  assert.equal(saved.id, 7)
  assert.equal(saved.title, 'Revised')
  assert.equal(calls.length, 3)
  assert.ok(calls[0].headers['Idempotency-Key'])
  assert.deepEqual(calls[0], calls[1])
  assert.equal(calls[2].url, '/api/events/7')
  assert.deepEqual(JSON.parse(calls[2].body), { title: 'Revised', expectedModifiedAt: 20 })
})

test('a tag retry that conflicts exposes the created baseline and full local draft for review', async t => {
  const options = { creation: createDraftCreation() }
  const draft = { name: 'Design', descriptionMarkdown: 'Notes' }
  const created = { ...draft, id: 't9', color: '#123456', priority: 0, isGroup: false, modifiedAt: 41 }
  let posts = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (options.method === 'POST') {
      if (++posts === 1) throw new TypeError('Response lost')
      return Response.json(created)
    }
    assert.equal(url, '/api/tags/t9')
    assert.deepEqual(JSON.parse(options.body), { name: 'Research', expectedModifiedAt: 41 })
    return Response.json({ code: 'version_conflict', modifiedAt: 42 }, { status: 409 })
  })
  await assert.rejects(saveTag(draft, null, options), /Response lost/)
  await assert.rejects(saveTag({ ...draft, name: 'Research' }, null, options), {
    code: 'version_conflict', creationBaseline: created, creationDraft: { ...created, name: 'Research' },
  })
})

test('a definitive validation rejection allows a corrected create request', async t => {
  const options = { creation: createDraftCreation() }
  const calls = []
  t.mock.method(globalThis, 'fetch', async (_url, request) => {
    const fields = JSON.parse(request.body)
    calls.push(fields.name)
    if (calls.length === 1) return Response.json({ error: 'Name required' }, { status: 400 })
    return Response.json({ ...fields, id: 't1', modifiedAt: 52 })
  })
  await assert.rejects(saveTag({ name: '' }, null, options), { status: 400 })
  assert.equal((await saveTag({ name: 'Research' }, null, options)).name, 'Research')
  assert.deepEqual(calls, ['', 'Research'])
})

test('missing records are distinct from unknown routes and deleted create receipts keep the record ID', async t => {
  const responses = [
    Response.json({ error: 'Unknown API endpoint.' }, { status: 404 }),
    Response.json({ error: 'Event not found.' }, { status: 404 }),
    Response.json({ error: 'A selected item no longer exists.' }, { status: 404 }),
    Response.json({ code: 'creation_deleted', id: 't7' }, { status: 410 }),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  await assert.rejects(loadItem(7), error => error.status === 404 && !error.code)
  await assert.rejects(loadItem(7), { status: 404, code: 'record_not_found' })
  await assert.rejects(deleteItem(7, undefined, 12), { status: 404, code: 'record_not_found' })
  await assert.rejects(saveTag({ name: 'Design' }, null, { creation: createDraftCreation() }), {
    code: 'creation_deleted', id: 't7',
  })
})
