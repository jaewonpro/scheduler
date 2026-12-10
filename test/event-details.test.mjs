import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

test('event lists return previews and detail reads return complete selected records across connections', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-event-details-'))
  const dbFile = join(dir, 'calendar.sqlite')
  const scheduled = {
    id: 3, title: 'Release', state: 'wip', tagIds: ['work'], parentId: null,
    start: '2026-12-01T09:00:00.000Z', end: '2026-12-01T10:00:00.000Z',
    descriptionPages: [
      { id: 'p1', markdown: 'Private notes from the earlier page' },
      { id: 'p2', markdown: '**Ship** the [guide](https://example.com/private)' },
    ],
  }
  const blank = { id: 10, title: 'Draft', start: '2026-12-03T09:00:00Z', descriptionPages: [{ id: 'n', markdown: 'Previous page' }, { id: 'b', markdown: '' }] }
  const legacy = { id: 12, title: 'Old record' }
  await writeCalendarDatabase(dbFile, { items: [scheduled, blank, legacy], eventCounter: 20 })
  const handler = apiMiddleware(dbFile)
  const server = createServer(handler)
  const reader = apiMiddleware(dbFile)
  const readerServer = createServer(reader)
  t.after(async () => {
    for (const active of [server, readerServer]) {
      if (active.listening) await new Promise(resolve => active.close(resolve))
    }
    await handler.close()
    await reader.close()
    await rm(dir, { recursive: true, force: true })
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  await new Promise((resolve, reject) => readerServer.once('error', reject).listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port + '/api/events'
  const readerUrl = 'http://127.0.0.1:' + readerServer.address().port + '/api/events'
  const readDetails = body => fetch(url + '/details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })

  const list = await fetch(url)
  assert.equal(list.status, 200)
  const summaries = await list.json()
  const scheduledDetail = {
    ...scheduled, modifiedAt: 0, currentPageId: 'p2', stateName: '',
    steps: [{ id: 'p1', state: 'todo', stateName: '' }, { id: 'p2', state: 'wip', stateName: '' }],
  }
  const oldSteps = ['todo', 'wip', 'done'].map(state => ({ id: state, state, stateName: '' }))
  const oldDetail = {
    ...legacy, modifiedAt: 0, state: 'todo', stateName: '', currentPageId: 'todo', steps: oldSteps,
    descriptionPages: oldSteps.map(({ id }) => ({ id, markdown: '' })),
  }
  const blankDetail = {
    ...blank, modifiedAt: 0, state: 'todo', stateName: '', currentPageId: 'b',
    steps: blank.descriptionPages.map(({ id }) => ({ id, state: 'todo', stateName: '' })),
  }
  const { descriptionPages, ...fields } = scheduledDetail
  assert.deepEqual(summaries[0], { ...fields, descriptionPreview: 'Ship the guide' })
  assert.deepEqual(summaries.map(entry => entry.descriptionPreview), ['Ship the guide', '', ''])
  assert.ok(summaries.every(entry => !Object.hasOwn(entry, 'descriptionPages')))
  const range = new URLSearchParams({ start: '2026-12-01T08:00:00Z', end: '2026-12-01T11:00:00Z' })
  assert.deepEqual(await (await fetch(url + '?' + range)).json(), [summaries[0]])

  assert.deepEqual(await (await fetch(url + '/3')).json(), scheduledDetail)
  assert.deepEqual(await (await fetch(url + '/12')).json(), oldDetail)
  const details = await readDetails({ ids: [12, 3, 10] })
  assert.equal(details.status, 200)
  assert.deepEqual(await details.json(), [oldDetail, scheduledDetail, blankDetail])
  assert.deepEqual(await (await readDetails({ ids: [] })).json(), [])
  assert.equal((await fetch(url + '/1')).status, 404)
  assert.equal((await readDetails({ ids: [3, 1] })).status, 404)
  for (const body of [{ ids: [3, 3] }, { ids: ['3'] }, { ids: [0] }, { ids: [1.5] }, { ids: 3 }, { ids: [3], action: 'delete' }]) {
    assert.equal((await readDetails(body)).status, 400)
  }
  assert.equal((await fetch(url + '/details')).status, 405)
  assert.equal((await (await fetch(readerUrl)).json()).find(item => item.id === 10).descriptionPreview, '')

  const update = await fetch(url + '/10?view=summary', {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      expectedModifiedAt: blankDetail.modifiedAt, currentPageId: 'n',
      descriptionPages: [{ id: 'n', markdown: '**Ready**' }, { id: 'b', markdown: '' }],
    }),
  })
  assert.equal(update.status, 200)
  const updated = await update.json()
  assert.equal(updated.descriptionPreview, 'Ready')
  assert.equal(Object.hasOwn(updated, 'descriptionPages'), false)
  assert.equal(updated.currentPageId, 'n')
  assert.ok(updated.modifiedAt > blankDetail.modifiedAt)
  assert.deepEqual((await (await fetch(url + '/10')).json()).descriptionPages, [{ id: 'n', markdown: '**Ready**' }, { id: 'b', markdown: '' }])

  // A reader opened before the write must observe the committed preview and version together.
  assert.deepEqual((await (await fetch(readerUrl)).json()).find(item => item.id === 10), updated)
})
