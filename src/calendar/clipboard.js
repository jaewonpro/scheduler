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
      || (mode === 'copy' && (typeof record.title !== 'string' || !record.title.trim()))
      || (record.start === null && record.end === null)
      || (record.start !== null && !isInstant(record.start)) || (record.end !== null && !isInstant(record.end))
      || (record.start !== null && record.end !== null && Date.parse(record.start) >= Date.parse(record.end))) return false
    ids.add(record.id)
  }
  return true
}

export function encodeCalendarClipboard(mode, records, token = null, origin = globalThis.location?.origin) {
  const payload = { mode, records, token, origin }
  if (!origin || origin === 'null' || !validPayload(payload)) throw new TypeError('Invalid calendar clipboard data.')
  records.forEach(requireClipboardStart)
  if (mode === 'cut') records.forEach(requireCutVersion)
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
export function localDayNumber(date) {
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

export function requireClipboardStart(item) {
  if (item.start == null) throw new TypeError(`Set a start date for item #${item.id}, then copy or cut it again.`)
  return item.start
}

function requireCutVersion(item) {
  if (!Number.isSafeInteger(item.modifiedAt) || item.modifiedAt < 0) {
    throw new TypeError('Cut the items again to move their current versions.')
  }
  return item.modifiedAt
}

export function shiftedEntries({ mode, records }, target) {
  const precise = target instanceof Date
  const destination = precise ? target.getTime() : focusedDayNumber(target)
  if (!Number.isFinite(destination)) throw new TypeError('Choose a destination time.')
  const earliest = records.reduce((first, item) => {
    // Older clipboard snapshots can contain items that only have an end date.
    const anchor = requireClipboardStart(item)
    const position = precise ? Date.parse(anchor) : localDayNumber(new Date(anchor))
    return Math.min(first, position)
  }, Infinity)
  const offset = destination - earliest
  return records.map(item => {
    const anchor = new Date(item.start)
    const duration = item.end == null ? 0 : Date.parse(item.end) - anchor.getTime()
    if (precise) anchor.setTime(anchor.getTime() + offset)
    // A zero-day Month shift must retain the exact occurrence of a repeated hour.
    else if (offset !== 0) anchor.setDate(anchor.getDate() + offset)
    const entry = mode === 'cut' ? {
      id: item.id, originalStart: item.start, originalEnd: item.end, expectedModifiedAt: requireCutVersion(item),
    } : item
    return {
      ...entry,
      start: anchor.toISOString(),
      end: item.end == null ? null : new Date(anchor.getTime() + duration).toISOString(),
    }
  })
}
