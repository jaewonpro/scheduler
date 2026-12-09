// Keep accepting clipboard text produced by the original Month view.
const prefix = 'Calendar month items v1: '
const dayLength = 86_400_000

function isInstant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    || !Number.isFinite(Date.parse(value))) return false
  const day = value.slice(0, 10)
  return new Date(day + 'T00:00:00Z').toISOString().slice(0, 10) === day
}

function validPayload({ mode, token, records }) {
  if (mode !== 'copy' && mode !== 'cut') return false
  if (!(mode === 'copy' && token === null) && (typeof token !== 'string' || !token)) return false
  if (!Array.isArray(records) || !records.length) return false
  const ids = new Set()
  for (const record of records) {
    if (!record || !Number.isSafeInteger(record.id) || record.id < 1 || ids.has(record.id)
      || typeof record.title !== 'string' || !record.title.trim()
      || !isInstant(record.start) || !isInstant(record.end) || Date.parse(record.start) >= Date.parse(record.end)) return false
    ids.add(record.id)
  }
  return true
}

export function encodeCalendarClipboard(mode, records, token = null, origin = globalThis.location?.origin) {
  const payload = { mode, records, token, origin }
  if (!origin || origin === 'null' || !validPayload(payload)) throw new TypeError('Invalid calendar clipboard data.')
  return prefix + JSON.stringify(payload)
}

export function decodeCalendarClipboard(text, origin = globalThis.location?.origin) {
  if (!origin || origin === 'null' || typeof text !== 'string' || !text.startsWith(prefix)) return null
  try {
    const payload = JSON.parse(text.slice(prefix.length))
    if (!payload || payload.origin !== origin || !validPayload(payload)) return null
    const { mode, records, token } = payload
    return { mode, records, token }
  } catch {
    return null
  }
}

// Count civil days using their calendar fields, independent of the local day's elapsed length.
function localDayNumber(date) {
  const midnight = new Date(0)
  midnight.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
  return midnight.getTime() / dayLength
}

function focusedDayNumber(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(value + 'T00:00:00Z')
    if (Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value) return date.getTime() / dayLength
  }
  throw new TypeError('Choose a destination date.')
}

export function shiftedEntries({ mode, records }, target) {
  const precise = target instanceof Date
  const destination = precise ? target.getTime() : focusedDayNumber(target)
  if (!Number.isFinite(destination)) throw new TypeError('Choose a destination time.')
  const earliest = records.reduce((first, item) => {
    const position = precise ? Date.parse(item.start) : localDayNumber(new Date(item.start))
    return Math.min(first, position)
  }, Infinity)
  const offset = destination - earliest
  return records.map(item => {
    const start = new Date(item.start)
    const duration = Date.parse(item.end) - start.getTime()
    if (precise) start.setTime(start.getTime() + offset)
    // A zero-day Month shift must retain the exact occurrence of a repeated hour.
    else if (offset !== 0) start.setDate(start.getDate() + offset)
    const end = new Date(start.getTime() + duration)
    const entry = mode === 'cut' ? { id: item.id, originalStart: item.start, originalEnd: item.end } : item
    return { ...entry, start: start.toISOString(), end: end.toISOString() }
  })
}
