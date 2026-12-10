import assert from 'node:assert/strict'
import { link, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkDatabaseLocation, databaseFile, sqliteFiles } from '../server/storage/files.mjs'
import { calendarStore } from '../server/storage/sqlite/store.mjs'
import { temporaryCalendar } from '../test-support/calendar-fixture.mjs'

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'calendar-sqlite-paths-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  return directory
}

test('the default calendar database lives under the project data directory', async t => {
  const directory = await fixture(t)
  assert.equal(databaseFile(directory, ''), join(directory, 'data', 'calendar.sqlite'))
})

test('a database override protects the database and each SQLite sidecar from build output', async t => {
  const directory = await fixture(t)
  const output = join(directory, 'web')
  const database = join(output, 'custom.sqlite')
  assert.equal(databaseFile(directory, database), database)
  const files = sqliteFiles(database)
  for (const suffix of ['', '-journal', '-shm', '-wal']) assert.ok(files.includes(database + suffix))
})

test('SQLite initializes a calendar at a JSON or legacy JSON filename', async t => {
  const directory = await fixture(t)
  for (const name of ['work.json', 'tags.json.legacy']) {
    const dbFile = databaseFile(directory, join(directory, name))
    const store = calendarStore({ dbFile })
    try {
      assert.deepEqual((await store()).listEvents(), [])
    } finally {
      await store.close()
    }
  }
})

test('database overrides reject lock and SQLite sidecar filenames regardless of case', async t => {
  const directory = await fixture(t)
  for (const name of ['work.json.LOCK', 'custom-WaL', 'custom-ShM', 'custom-JOURNAL']) {
    assert.throws(() => databaseFile(directory, join(directory, name)), `Accepted a database at ${name}`)
  }
})

test('a database or rollback journal hardlinked to a JSON snapshot preserves the original file', async t => {
  const directory = await fixture(t)
  const catalog = join(directory, 'tags.json')
  const database = join(directory, 'calendar.sqlite')
  const original = '[{"name":"Original catalog"}]'
  await writeFile(catalog, original)
  for (const suffix of ['', '-journal']) {
    await link(catalog, database + suffix)
    const store = calendarStore({ dbFile: database })
    try {
      await assert.rejects(store(), suffix ? /sidecar.*hard links/ : /not a database/i)
    } finally {
      await store.close()
    }
    assert.equal(await readFile(catalog, 'utf8'), original)
    await rm(database + suffix)
  }
  await checkDatabaseLocation(database)
})

test('an initialized SQLite database with another hard link can be reopened without changing it', async t => {
  const { dir, open } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const alias = join(dir, 'alias.sqlite')
  const request = open(dbFile)
  const original = await request('POST', '/api/events', { title: 'Saved event', start: '2026-12-10T09:00:00Z' })
  await request.close()
  const bytes = await readFile(dbFile)
  await link(dbFile, alias)
  const reopened = calendarStore({ dbFile: alias })
  try {
    assert.deepEqual((await reopened()).getEvent(original.id), original)
  } finally {
    await reopened.close()
  }
  assert.deepEqual(await readFile(dbFile), bytes)
})
