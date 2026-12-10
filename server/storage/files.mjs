import { statSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'

function checkDatabaseFilename(database) {
  if (/(?:\.lock|-(?:journal|wal|shm))$/i.test(basename(database))) {
    throw new Error('Choose a CALENDAR_DB_FILE distinct from lock files and SQLite sidecars.')
  }
}

export function databaseFile(projectRoot, override = process.env.CALENDAR_DB_FILE) {
  const database = resolve(override || join(projectRoot, 'data', 'calendar.sqlite'))
  checkDatabaseFilename(database)
  return database
}

export function sqliteFiles(database) {
  return [database, database + '-journal', database + '-wal', database + '-shm']
}

// SQLite may create, truncate or unlink its journal. Check the journal names as well as
// the main file before SQLite touches a store reached through links or junctions.
export async function checkDatabaseLocation(database) {
  checkDatabaseFilename(database)
  const paths = sqliteFiles(database)
  const identities = await Promise.all(paths.map(async path => {
    let info;
    try {
      info = statSync(path, { bigint: true })
      if (info == null) throw new Error(`Failed to resolve stat for path: ${path}`);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }

    // A rollback or checkpoint can overwrite an unrelated file linked to a sidecar.
    if (path !== database && info?.isFile() && info.nlink > 1n) {
      throw new Error(`Calendar database sidecar "${path}" has multiple hard links. Choose a distinct CALENDAR_DB_FILE.`)
    }

    return { path, inode: info?.ino ? `${info.dev}:${info.ino}` : undefined }
  }))

  for (let i = 0; i < paths.length; i++) {
    const { path, inode } = identities[i]
    if (identities.slice(0, i).some(other => relative(other.path, path) === '' || (inode && inode === other.inode))) {
      throw new Error(`Calendar database or sidecar "${paths[i]}" shares a path with another storage file. Choose a distinct CALENDAR_DB_FILE.`)
    }
  }
}
