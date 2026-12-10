import { createHash } from 'node:crypto'
import { ApiError } from '../error.mjs'

export function creationRequest(idempotencyKey, body) {
  if (idempotencyKey === undefined) return null
  if (typeof idempotencyKey !== 'string' || !/^[A-Za-z0-9._~-]{1,128}$/.test(idempotencyKey)) {
    throw new ApiError(400, 'Use 1–128 letters, digits, dots, underscores, tildes or hyphens for Idempotency-Key.')
  }
  // Object member order may change on retry. Array order is significant for workflow pages.
  const canonical = JSON.stringify(body, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]))
      : value)
  return { key: 'key:' + idempotencyKey, hash: createHash('sha256').update(canonical).digest('base64url') }
}

export function findCreation(store, kind, request) {
  const receipt = request && store.receipt(kind, request.key)
  if (!receipt) return null
  if (receipt.hash !== request.hash) {
    throw new ApiError(409, 'This creation key was already used for a different draft.',
      { code: 'creation_key_reused', id: receipt.assigned.id })
  }
  const exists = kind === 'event' ? store.eventExists(receipt.assigned.id) : store.tagExists(receipt.assigned.id)
  if (!exists) {
    throw new ApiError(410, 'The record created by this request has since been deleted.',
      { code: 'creation_deleted', id: receipt.assigned.id })
  }
  return receipt.assigned
}

// Save only server-assigned fields. The retried body supplies the draft, including its Markdown.
// Commit the receipt with its record and retain it after deletion to prevent resurrection.
export function rememberCreation(store, kind, request, assigned) {
  if (!request) return
  store.saveReceipt(kind, request.key, { hash: request.hash, assigned })
}
