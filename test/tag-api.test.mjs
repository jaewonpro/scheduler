import assert from 'node:assert/strict'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'

import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

test('tag list and subset return presentation fields, and detail and writes return the full tag', async t => {
  const { open } = await temporaryCalendar(t)
  const request = open()
  const first = await request('POST', '/api/tags', {
    name: 'Work', color: '#123456', priority: 7, isGroup: true,
    descriptionMarkdown: '# Long-form tag notes',
  })
  const second = await request('POST', '/api/tags', { name: 'Second' })
  assert.equal(first.id, 't1')
  assert.equal(second.id, 't2')
  assert.ok(Number.isSafeInteger(first.modifiedAt) && first.modifiedAt > 0)
  assert.equal(first.descriptionMarkdown, '# Long-form tag notes')
  const summary = {
    id: 't1', name: 'Work', color: '#123456', priority: 7, isGroup: true,
    modifiedAt: first.modifiedAt,
  }
  const { descriptionMarkdown, ...secondSummary } = second
  assert.equal(descriptionMarkdown, '')
  assert.deepEqual(await request('GET', '/api/tags'), [summary, secondSummary])
  assert.deepEqual(await request('GET', '/api/tags?ids=t2,missing,t1,t2'), [summary, secondSummary])
  assert.deepEqual(await request('GET', '/api/tags?ids=t2,missing,t2'), [secondSummary])
  assert.deepEqual(await request('GET', '/api/tags?ids=missing'), [])
  assert.deepEqual(await request('GET', '/api/tags?ids='), [])
  assert.deepEqual(await request('GET', '/api/tags/t1'), first)
  const edited = await request('PATCH', '/api/tags/t1', { name: 'New name', expectedModifiedAt: first.modifiedAt })
  assert.ok(edited.modifiedAt > first.modifiedAt)
  assert.deepEqual(edited, { ...first, name: 'New name', modifiedAt: edited.modifiedAt })
  assert.deepEqual(await request('GET', '/api/tags/t1'), edited)
  await request('GET', '/api/tags/missing', undefined, 404)
})

test('tag IDs survive deleting the last tag and concurrent allocation through independent handlers', async t => {
  const { open } = await temporaryCalendar(t)
  const a = open()
  const first = await a('POST', '/api/tags', { name: 'First' })
  assert.equal(first.id, 't1')
  await a('DELETE', '/api/tags/t1?expectedModifiedAt=' + first.modifiedAt)
  await a('GET', '/api/tags/t1', undefined, 404)
  assert.deepEqual(await a('GET', '/api/tags'), [])
  await a.close()
  const reopened = open()
  const b = open()
  const added = await Promise.all(Array.from({ length: 5 }, (_, i) =>
    (i % 2 ? reopened : b)('POST', '/api/tags', { name: 'Tag ' + i })))
  assert.deepEqual(added.map(tag => tag.id).sort(), ['t2', 't3', 't4', 't5', 't6'])
  const saved = await reopened('GET', '/api/tags')
  assert.deepEqual(saved.map(tag => tag.id), ['t2', 't3', 't4', 't5', 't6'])
})

test('tag updates require the observed version, accept matching no-ops and reject a concurrent stale save', async t => {
  const { open } = await temporaryCalendar(t)
  const a = open()
  const b = open()
  const tag = await a('POST', '/api/tags', { name: 'Initial' })
  const path = '/api/tags/' + tag.id
  const version = tag.modifiedAt
  await a('PATCH', path, { name: 'Missing precondition' }, 400)
  await a('PATCH', path, { expectedModifiedAt: String(version), name: 'Wrong type' }, 400)
  await a('DELETE', path, undefined, 400)
  assert.deepEqual(await a('PATCH', path, { expectedModifiedAt: version, name: 'Initial' }), tag)

  const results = await Promise.all([
    a('PATCH', path, { expectedModifiedAt: version, name: 'First client' }, [200, 409]),
    b('PATCH', path, { expectedModifiedAt: version, name: 'Second client' }, [200, 409]),
  ])
  const saved = results.find(result => !result.error && result.id === tag.id)
  const rejected = results.find(result => result.code === 'version_conflict')
  assert.ok(saved?.modifiedAt > version)
  assert.equal(rejected?.modifiedAt, saved.modifiedAt)
  const staleNoop = await a('PATCH', path, { expectedModifiedAt: version, name: saved.name }, 409)
  assert.equal(staleNoop.code, 'version_conflict')
  assert.deepEqual(await a('GET', path), saved)
})

test('deleting a tag checks its version before removing assignments and advances only affected event versions', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const futureVersion = Date.now() + 3_600_000
  const items = [
    { id: 1, title: 'Both', start: '2026-12-09T10:00:00Z', tagIds: ['t1', 't2'], modifiedAt: futureVersion },
    { id: 2, title: 'One', start: '2026-12-09T11:00:00Z', tagIds: ['t1'] },
    { id: 3, title: 'Other', start: '2026-12-09T12:00:00Z', tagIds: ['t2'], modifiedAt: 23 },
  ]
  await writeCalendarDatabase(dbFile, { items, eventCounter: 3 })
  const request = open(dbFile)
  const tag = await request('POST', '/api/tags', { name: 'Delete me' })
  await request('POST', '/api/tags', { name: 'Keep me' })

  const path = '/api/tags/' + tag.id
  const revised = await request('PATCH', path, { expectedModifiedAt: tag.modifiedAt, priority: 1 })
  const stale = await request('DELETE', path + '?expectedModifiedAt=' + tag.modifiedAt, undefined, 409)
  assert.equal(stale.code, 'version_conflict')
  assert.equal(stale.modifiedAt, revised.modifiedAt)
  const ids = [1, 2, 3]
  const before = await request('POST', '/api/events/details', { ids }, 200)
  assert.deepEqual(before.map(item => item.tagIds), items.map(item => item.tagIds))
  assert.deepEqual(before.map(item => item.modifiedAt), [futureVersion, 0, 23])
  assert.deepEqual(await request('GET', path), revised)
  await request('DELETE', path + '?expectedModifiedAt=' + revised.modifiedAt)
  const [assigned, legacy, untouched] = await request('POST', '/api/events/details', { ids }, 200)
  assert.deepEqual(assigned, { ...before[0], tagIds: ['t2'], modifiedAt: futureVersion + 1 })
  assert.deepEqual(legacy, { ...before[1], tagIds: [], modifiedAt: legacy.modifiedAt })
  assert.ok(Number.isSafeInteger(legacy.modifiedAt) && legacy.modifiedAt > 0)
  assert.deepEqual(untouched, before[2])
  const next = await request('POST', '/api/events', { title: 'Next', start: items[0].start })
  assert.equal(next.id, 4)
})

test('existing tag IDs retain their details and assignments, and deletion keeps the highest issued suffix', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const uuid = '8289a30a-6f77-4566-aaa1-3d7687e239a7'
  const tags = [
    { id: 't47', name: 'Highest', descriptionMarkdown: 'legacy high suffix' },
    { id: uuid, name: 'Original UUID', descriptionMarkdown: '**legacy notes**', isGroup: true },
    { id: 'old tag/1', name: 'Old label', descriptionMarkdown: 'encoded detail' },
  ]
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, {
    items: [{ id: 1, title: 'Original item', tagIds: [uuid] }], tags, tagCounter: 47,
  })
  const request = open(dbFile)
  const detail = await request('GET', '/api/tags/' + uuid)
  assert.equal(detail.id, uuid)
  assert.equal(detail.descriptionMarkdown, '**legacy notes**')
  assert.equal((await request('GET', '/api/tags/' + encodeURIComponent('old tag/1'))).descriptionMarkdown, 'encoded detail')
  assert.deepEqual((await request('GET', '/api/events'))[0].tagIds, [uuid])
  assert.equal((await request('GET', '/api/tags/t47')).modifiedAt, 0)
  await request('DELETE', '/api/tags/t47?expectedModifiedAt=0')
  assert.equal((await request('POST', '/api/tags', { name: 'Next' })).id, 't48')
})

test('independent databases retain separate tag counters even when both tag lists are empty', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const customDb = join(dir, 'custom.sqlite')
  const defaultDb = join(dir, 'calendar.sqlite')
  await Promise.all([
    writeCalendarDatabase(customDb, { tagCounter: 65 }),
    writeCalendarDatabase(defaultDb, { tagCounter: 70 }),
  ])
  const custom = open(customDb)
  assert.deepEqual(await custom('GET', '/api/tags'), [])
  assert.equal((await custom('POST', '/api/tags', { name: 'New' })).id, 't66')
  assert.equal((await open(defaultDb)('POST', '/api/tags', { name: 'New' })).id, 't71')
})

test('exhausted tag IDs reject creation without changing the catalog', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, { tagCounter: Number.MAX_SAFE_INTEGER })
  const request = open(dbFile)
  await request('POST', '/api/tags', { name: 'Cannot allocate' }, 409)
  assert.deepEqual(await request('GET', '/api/tags'), [])
})

test('a failed tag deletion rolls back the definition, item assignments and modified versions together', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const request = open(dbFile)
  const tag = await request('POST', '/api/tags', { name: 'Shared label' })
  const first = await request('POST', '/api/events', { title: 'First', start: '2026-12-09T09:00:00Z', tagIds: [tag.id] })
  const second = await request('POST', '/api/events', { title: 'Second', start: '2026-12-09T10:00:00Z', tagIds: [tag.id] })
  const ids = [first.id, second.id]
  const before = await request('POST', '/api/events/details', { ids }, 200)
  const db = new DatabaseSync(dbFile)
  try {
    db.exec("CREATE TRIGGER fail_tag_delete BEFORE DELETE ON tags BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END")
    const reported = t.mock.method(console, 'error', () => {})
    await request('DELETE', '/api/tags/' + tag.id + '?expectedModifiedAt=' + tag.modifiedAt, undefined, 500)
    reported.mock.restore()
    assert.deepEqual(await request('GET', '/api/tags/' + tag.id), tag)
    assert.deepEqual(await request('POST', '/api/events/details', { ids }, 200), before)
    db.exec('DROP TRIGGER fail_tag_delete')
  } finally {
    db.close()
  }
  await request('DELETE', '/api/tags/' + tag.id + '?expectedModifiedAt=' + tag.modifiedAt)
  const after = await request('POST', '/api/events/details', { ids }, 200)
  for (const [index, item] of after.entries()) {
    assert.deepEqual(item.tagIds, [])
    assert.ok(item.modifiedAt > before[index].modifiedAt)
  }
})
