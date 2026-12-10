import { statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { checkDatabaseLocation, databaseFile } from '../server/storage/files.mjs'
import { CalendarRecords } from '../server/storage/sqlite/records.mjs'
import { isCalendarDatabaseInitialized } from '../server/storage/sqlite/store.mjs'
import { transaction } from '../server/storage/sqlite/transaction.mjs'
import { groupIdSet, groupTagIds } from '../shared/group-tags.mjs'

async function readAuditData(dataFile) {
  await checkDatabaseLocation(dataFile)
  if (!statSync(dataFile, { throwIfNoEntry: false })) {
    return { items: [], tags: [], note: 'No stored items. The database does not exist yet.' }
  }
  const db = new DatabaseSync(dataFile, { readOnly: true })
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    return transaction(db, () => {
      if (!isCalendarDatabaseInitialized(db)) {
        return { items: [], tags: [], note: 'No stored items. The database has not been initialized.' }
      }
      const records = new CalendarRecords(db)
      return { items: records.relations(), tags: records.listTags() }
    }, false)
  } finally {
    db.close()
  }
}

const dataFile = databaseFile(fileURLToPath(new URL('../', import.meta.url)))
const { items, tags, note } = await readAuditData(dataFile)
const groups = groupIdSet(tags)
const names = new Map(tags.map(tag => [tag.id, tag.name]))
const conflicts = []
for (const item of items) {
  const ids = groupTagIds(item.tagIds ?? [], groups)
  if (ids.length > 1) conflicts.push({ itemId: item.id, groups: ids.map(id => ({ id, name: names.get(id) })) })
}
console.log(JSON.stringify({
  dataFile, totalItems: items.length, groupTags: groups.size, itemsWithMultipleGroups: conflicts.length, conflicts,
  note,
}, null, 2))
