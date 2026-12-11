import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { calendarStore } from '../server/storage/sqlite/store.mjs'
import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const start = '2026-12-09T11:00:00.000Z'

test('rolled-back changes do not advance the calendar revision', async t => {
  const { dir } = await temporaryCalendar(t)
  const store = calendarStore({ dbFile: join(dir, 'calendar.sqlite') })
  try {
    const before = await store.revision()
    await assert.rejects(store.write(records => {
      records.setCounter('event', 1)
      throw new Error('Abort write')
    }), /Abort write/)
    assert.equal(await store.revision(), before)
    await store.write(records => records.setCounter('event', 1))
    assert.notEqual(await store.revision(), before)
  } finally {
    await store.close()
  }
})

test('opening a foreign or unsupported database leaves its contents intact', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  for (const version of [0, 2, 4]) {
    const db = new DatabaseSync(dbFile)
    try {
      if (version) db.exec(`PRAGMA application_id = 0x43414c31; PRAGMA user_version = ${version}`)
      else db.exec("CREATE TABLE sample(note TEXT); INSERT INTO sample VALUES ('keep me')")
    } finally {
      db.close()
    }
    const before = await readFile(dbFile)
    const getStore = calendarStore({ dbFile })
    try {
      await assert.rejects(getStore(), version ? /Unsupported Calendar database version/ : /another database/)
    } finally {
      await getStore.close()
    }
    assert.deepEqual(await readFile(dbFile), before)
  }
})

test('simultaneous first opens share an empty calendar and ignore neighboring JSON snapshots', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const snapshots = ['events.json', 'tags.json']
  for (const name of snapshots) await writeFile(join(dir, name), 'archived snapshot')
  const first = open(dbFile)
  const second = open(dbFile)
  const [events, tags] = await Promise.all([first('GET', '/api/events'), second('GET', '/api/tags')])
  assert.deepEqual(events, [])
  assert.deepEqual(tags, [])
  const item = await first('POST', '/api/events', { title: 'First event', start })
  const tag = await second('POST', '/api/tags', { name: 'First tag' })
  assert.equal(item.id, 1)
  assert.equal(tag.id, 't1')
  assert.equal((await second('GET', '/api/events/1')).title, item.title)
  assert.equal((await first('GET', '/api/tags/t1')).name, tag.name)
  await Promise.all([first.close(), second.close()])
  for (const name of snapshots) assert.equal(await readFile(join(dir, name), 'utf8'), 'archived snapshot')
  assert.deepEqual((await readdir(dir)).sort(), ['calendar.sqlite', ...snapshots])
})

test('the same store handle can retry initialization after a failed open', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const getStore = calendarStore({ dbFile })
  const db = new DatabaseSync(dbFile)
  try {
    db.exec('CREATE TABLE staging (value TEXT)')
    await assert.rejects(getStore(), /another database/)
    db.exec('DROP TABLE staging')
    const store = await getStore()
    assert.deepEqual(store.listEvents(), [])
    assert.equal(store.counter('event'), 0)
  } finally {
    db.close()
    await getStore.close()
  }
})

test('existing SQLite records retain workflow, exact text, missing fields and issued IDs across restarts', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const pages = [
    { id: 'z', markdown: '  # 자료\r\n\r\n* one  \r\n* two\r\n' },
    { id: 'a', markdown: '**Now** building\r\n\r\n' },
    { id: 'm', markdown: '  | A\u0000B 📅 |\r\n' },
  ]
  const steps = pages.map(({ id }, i) => ({ id, state: ['todo', 'wip', 'done'][i], stateName: ['Plan', 'Build', 'Ship'][i] }))
  const tagId = 'Engineering / 제품'
  const tagNotes = '\r\n# Notes 📅\r\n\r\nA\u0000B\udfff  \r\n'
  const tag = { id: tagId, name: 'Engineering', isGroup: true, modifiedAt: 410, descriptionMarkdown: tagNotes }
  const child = {
    id: 3, title: 'Worker', start: '2026-12-09T20:00:00+09:00', end: null, createdAt: start,
    modifiedAt: 430, tagIds: [tagId], parentId: 19, steps, currentPageId: 'a', descriptionPages: pages,
  }
  await writeCalendarDatabase(dbFile, {
    items: [child, { id: 19, title: 'Unscheduled parent', end: null }],
    tags: [tag], eventCounter: 101, tagCounter: 98,
  })
  const client = open(dbFile)
  const detail = await client('GET', '/api/events/3')
  assert.deepEqual(detail, { ...child, state: 'wip', stateName: 'Build' })
  const { descriptionPages, ...rest } = detail
  const range = new URLSearchParams({ start: '2026-12-09T10:00:00Z', end: '2026-12-09T12:00:00Z' })
  assert.deepEqual(await client('GET', '/api/events?' + range), [{ ...rest, descriptionPreview: 'Now building' }])
  const [parent, selected] = await client('POST', '/api/events/details', { ids: [19, 3] }, 200)
  assert.equal(Object.hasOwn(parent, 'start'), false)
  assert.equal(parent.end, null)
  assert.deepEqual(selected.descriptionPages, descriptionPages)
  const [listedTag] = await client('GET', '/api/tags')
  assert.equal(Object.hasOwn(listedTag, 'descriptionMarkdown'), false)
  const tagPath = '/api/tags/' + encodeURIComponent(tagId)
  assert.equal((await client('GET', tagPath)).descriptionMarkdown, tagNotes)
  const changed = await client('PATCH', '/api/events/3', { title: 'Saved in SQLite', expectedModifiedAt: 430 })
  await client('DELETE', tagPath + '?expectedModifiedAt=410')
  await client.close()

  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'delete')
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  } finally {
    db.close()
  }
  const restarted = open(dbFile)
  const item = await restarted('GET', '/api/events/3')
  assert.equal(item.title, changed.title)
  assert.deepEqual(item.tagIds, [])
  assert.ok(item.modifiedAt > changed.modifiedAt)
  assert.deepEqual(item.descriptionPages, pages)
  assert.deepEqual(await restarted('GET', '/api/tags'), [])
  assert.equal((await restarted('POST', '/api/events', { title: 'Next', start })).id, 102)
  assert.equal((await restarted('POST', '/api/tags', { name: 'Next tag' })).id, 't99')
})
