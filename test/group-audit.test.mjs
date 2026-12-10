import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { temporaryCalendar, writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

const exec = promisify(execFile)
const audit = fileURLToPath(new URL('../scripts/audit-groups.mjs', import.meta.url))

async function runAudit(dbFile) {
  const options = { env: { ...process.env, CALENDAR_DB_FILE: dbFile } }
  return JSON.parse((await exec(process.execPath, [audit], options)).stdout)
}

test('group audit leaves missing and uninitialized databases untouched', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  const missing = await runAudit(dbFile)
  assert.equal(missing.dataFile, dbFile)
  assert.equal(missing.totalItems, 0)
  assert.deepEqual(await readdir(dir), [])

  await writeFile(dbFile, '')
  const uninitialized = await runAudit(dbFile)
  assert.equal(uninitialized.dataFile, dbFile)
  assert.equal(uninitialized.totalItems, 0)
  assert.equal((await readFile(dbFile)).length, 0)
  assert.deepEqual(await readdir(dir), ['calendar.sqlite'])
})

test('group audit reports an empty calendar without changing the database', async t => {
  const { dir } = await temporaryCalendar(t)
  const dbFile = join(dir, 'calendar.sqlite')
  await writeCalendarDatabase(dbFile, {})
  const before = await readFile(dbFile)
  assert.deepEqual(await runAudit(dbFile), {
    dataFile: dbFile, totalItems: 0, groupTags: 0, itemsWithMultipleGroups: 0, conflicts: [],
  })
  assert.deepEqual(await readFile(dbFile), before)
})
