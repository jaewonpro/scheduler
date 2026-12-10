import { ApiError } from '../../error.mjs'

// The callback is synchronous so requests cannot interleave on one connection.
export function transaction(db, action, write = true) {
  let began = false
  try {
    db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    began = true
    const result = action()
    if (result && typeof result.then === 'function') throw new TypeError('SQLite transaction callbacks must be synchronous.')
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (began) {
      // Some I/O errors roll back internally. Keep the original error in that case.
      try { db.exec('ROLLBACK') } catch { /* already rolled back */ }
    }
    // The low byte is SQLite's primary result code, including for extended errors.
    if ([5, 6].includes(error.errcode & 0xff)) throw new Error('Storage is busy. Retry later.')
    throw error
  }
}
