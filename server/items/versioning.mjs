import { ApiError } from '../error.mjs'

function validVersion(value) {
  return Number.isSafeInteger(value) && value >= 0
}

export function readVersionQuery(values) {
  if (values.length !== 1 || !/^(0|[1-9]\d*)$/.test(values[0])) return undefined
  return Number(values[0])
}

export function modifiedAtOf(record) {
  // Legacy records share a stable initial version until their first change.
  if (record?.modifiedAt === undefined) return 0
  if (!validVersion(record.modifiedAt)) throw new Error('Invalid version in calendar storage.')
  return record.modifiedAt
}

export function nextModifiedAt(record) {
  const version = Math.max(Date.now(), modifiedAtOf(record) + 1)
  if (!validVersion(version)) throw new Error('The record version cannot be advanced.')
  return version
}

export function requireVersion(record, expected) {
  if (!validVersion(expected)) throw new ApiError(400, 'Provide the expectedModifiedAt version of the record you read.')
  const modifiedAt = modifiedAtOf(record)
  if (expected !== modifiedAt) {
    throw new ApiError(409, 'This record changed after you loaded it. Review the latest version before saving.',
      { code: 'version_conflict', id: record.id, modifiedAt })
  }
}

export function requireDeletionVersion(expected) {
  if (!validVersion(expected)) {
    throw new ApiError(400, 'Provide one expectedModifiedAt version for the deletion.')
  }
}
