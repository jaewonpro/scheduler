import { ApiError } from '../../error.mjs'
import { normalizeLineEndings } from './line-endings.mjs'

function invalid() {
  throw new ApiError(400, 'Provide valid description page changes.')
}

function conflict() {
  throw new ApiError(409, 'The description page or its order changed while you were editing. Copy your draft before reopening the item.')
}

function validIds(ids) {
  return Array.isArray(ids) && ids.every(id => typeof id === 'string' && id) && new Set(ids).size === ids.length
}

function sameOrder(a, b) {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

function sameMarkdown(a, b) {
  return a === b || (a !== null && b !== null && normalizeLineEndings(a) === normalizeLineEndings(b))
}

function replacement(before, after) {
  if (before === null && typeof after === 'string') return after
  if (typeof before !== 'string') invalid()
  if (after === null) return null
  if (!after || !Number.isSafeInteger(after.start) || !Number.isSafeInteger(after.end)
    || after.start < 0 || after.end < after.start || after.end > before.length || typeof after.text !== 'string') invalid()
  return before.slice(0, after.start) + after.text + before.slice(after.end)
}

export function descriptionPreconditionBytes({ pageEdits }) {
  if (!Array.isArray(pageEdits?.changes)) return 0
  // Charge the edited Markdown and IDs just as a descriptionPages PATCH would.
  // The old values and the instructions for reconstructing each page are overhead.
  const descriptionPages = []
  for (const change of pageEdits.changes) {
    if (typeof change?.id !== 'string') invalid()
    const markdown = replacement(change.before, change.after)
    if (markdown !== null) descriptionPages.push({ id: change.id, markdown })
  }
  const patchBytes = Buffer.byteLength(JSON.stringify({ pageEdits }))
  const pageBytes = Buffer.byteLength(JSON.stringify({ descriptionPages }))
  return Math.max(0, patchBytes - pageBytes)
}

export function mergeDescriptionEdits(currentPages, edits) {
  if (!edits || !Array.isArray(edits.changes) || !validIds(edits.changes.map(change => change?.id))) invalid()
  const current = new Map(currentPages.map(page => [page.id, page.markdown]))
  const order = edits.order
  let targetIds = [...current.keys()]
  if (order !== undefined) {
    if (!order || !validIds(order.before) || !validIds(order.after)) invalid()
    if (!sameOrder(targetIds, order.before) && !sameOrder(targetIds, order.after)) conflict()
    targetIds = order.after
  }

  for (const { id, before, after } of edits.changes) {
    // Older clients count CRLF as two characters. Apply their offsets before normalizing.
    const next = replacement(before, after)
    if (!order && (before === null || next === null)) invalid()
    const latest = current.get(id) ?? null
    if (!sameMarkdown(latest, before) && !sameMarkdown(latest, next)) conflict()
    if (next === null) current.delete(id)
    else current.set(id, next)
  }
  // An order change must account for every added or removed page.
  if (targetIds.length !== current.size || targetIds.some(id => !current.has(id))) invalid()
  return targetIds.map(id => ({ id, markdown: current.get(id) }))
}
