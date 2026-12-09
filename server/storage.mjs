import { randomUUID } from 'node:crypto'
import { mkdir, open, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export class ApiError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export async function readJsonChanges(req, fields) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Use application/json.')
  }
  let bytes = 0
  const chunks = []
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > 2 * 1024 * 1024) throw new ApiError(413, 'The submitted data is too large.')
    chunks.push(chunk)
  }
  let changes
  try {
    changes = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError(400, 'Provide a JSON object.')
  }
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)
    || !Object.keys(changes).length || Object.keys(changes).some(key => !fields.has(key))) {
    throw new ApiError(400, 'Provide an object with supported fields.')
  }
  return changes
}

export async function readJsonFile(dataFile) {
  return JSON.parse(await readFile(dataFile, 'utf8'))
}

export async function readRecords(dataFile) {
  const records = await readJsonFile(dataFile)
  if (!Array.isArray(records)) throw new Error('The stored records must be an array.')
  return records
}

export async function writeRecords(dataFile, records) {
  const temp = dataFile + '.' + randomUUID() + '.tmp'
  try {
    await writeFile(temp, JSON.stringify(records, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    await rename(temp, dataFile)
  } catch (error) {
    await rm(temp, { force: true })
    throw error
  }
}

// Both the dev and packaged servers can access the same files.
export async function withWriteLock(dataFile, action) {
  await mkdir(dirname(dataFile), { recursive: true })
  const lock = dataFile + '.lock'
  const deadline = Date.now() + 5000
  while (true) {
    let handle
    try {
      handle = await open(lock, 'wx', 0o600)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (Date.now() >= deadline) throw new ApiError(503, 'Storage is busy. Retry later or check for an abandoned lock.')
      await delay(30)
      continue
    }
    try {
      return await action()
    } finally {
      await handle.close()
      await rm(lock)
    }
  }
}
