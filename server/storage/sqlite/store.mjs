import { randomUUID } from 'node:crypto'
import { mkdir, open } from 'node:fs/promises'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { checkDatabaseLocation } from '../files.mjs'
import { CalendarRecords, createSchema } from './records.mjs'
import { transaction } from './transaction.mjs'

const applicationId = 0x43414c31 // CAL1
const schemaVersion = 3

export function isCalendarDatabaseInitialized(db) {
  const { application_id: id } = db.prepare('PRAGMA application_id').get()
  const { user_version: version } = db.prepare('PRAGMA user_version').get()
  if (id === applicationId && version === schemaVersion) return true
  if (id === applicationId) throw new Error(`Unsupported Calendar database version ${version}.`)
  if (id || version || db.prepare("SELECT 1 FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*' LIMIT 1").get()) {
    throw new Error('The configured SQLite file already contains another database. Choose a separate Calendar database file.')
  }
  return false
}

function initializeDatabase(db) {
  if (transaction(db, () => isCalendarDatabaseInitialized(db), false)) return
  transaction(db, () => {
    // A concurrent opener may have initialized the database before we acquired the write lock.
    if (isCalendarDatabaseInitialized(db)) return
    createSchema(db)
    db.exec(`PRAGMA application_id = ${applicationId}; PRAGMA user_version = ${schemaVersion}`)
  })
}

async function openStore(dbFile) {
  await checkDatabaseLocation(dbFile)
  await mkdir(dirname(dbFile), { recursive: true })
  // Create a private database file without changing permissions on existing databases.
  try { await (await open(dbFile, 'wx', 0o600)).close() } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const db = new DatabaseSync(dbFile)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON')
    initializeDatabase(db)
    return new CalendarRecords(db)
  } catch (error) {
    db.close()
    throw error
  }
}

export function calendarStore({ dbFile }) {
  const instance = randomUUID()
  let localRevision = 0
  let pending
  let closed = false
  const getStore = () => {
    if (closed) throw new Error('Calendar storage has been closed.')
    pending ??= openStore(dbFile).catch(error => {
      pending = undefined
      throw error
    })
    return pending
  }

  async function run(action, write) {
    const store = await getStore()
    // data_version only tracks other connections. Count local changes on
    // successful commits, since SQLite's total_changes also includes rollbacks.
    const before = write && store.totalChanges()
    const result = transaction(store.db, () => action(store), write)
    if (write && store.totalChanges() !== before) localRevision++
    return result
  }

  getStore.read = action => run(action, false)
  getStore.write = action => run(action, true)
  getStore.revision = () => getStore.read(store => `${instance}:${localRevision}:${store.dataVersion()}`)
  getStore.close = async () => {
    if (closed) return
    closed = true
    const store = await pending?.catch(() => {})
    store?.db.close()
  }
  return getStore
}
