import { itemStates } from '../../items/item-model.js'
import { nextStep } from '../../../shared/workflow.mjs'

const prefix = 'calendar.tasks.pendingState.'
const delay = 2000

export function createTaskStateChanges({ save, preview, failed, storage, storageFailed, resync, leaving }) {
  const pending = new Map()
  let reportedStorageFailure = false

  function access(operation) {
    try {
      const store = storage ?? globalThis.localStorage
      if (store) return operation(store)
    } catch {
      if (!reportedStorageFailure) storageFailed?.()
      reportedStorageFailure = true
    }
  }

  function schedule(id, intent, record) {
    const wait = Math.max(0, Math.min(delay, intent.due - Date.now()))
    const entry = { ...intent, record }
    pending.set(id, entry)
    preview(id, intent.step)
    if (wait === 0) flush(id)
    else entry.timer = setTimeout(() => flush(id), wait)
  }

  function clear(id, entry) {
    clearTimeout(entry?.timer)
    const key = prefix + id
    if (entry?.record) access(store => {
      if (store.getItem(key) === entry.record) store.removeItem(key)
    })
    pending.delete(id)
    preview(id, null)
  }

  function cycle(item) {
    const { id, modifiedAt } = item
    const entry = pending.get(id)
    if (entry?.request) return
    if (entry && entry.expectedModifiedAt !== modifiedAt) {
      clear(id, entry)
      failed(id, new Error('This item changed while its state change was pending. Choose its step again.'))
      return
    }
    clearTimeout(entry?.timer)
    const initialPageId = entry?.initialPageId ?? item.currentPageId
    const step = nextStep(item, entry?.step.id ?? initialPageId)
    if (step.id === initialPageId) {
      if (entry) clear(id, entry)
      return
    }
    const intent = { step, initialPageId, expectedModifiedAt: modifiedAt, due: Date.now() + delay }
    const record = access(store => {
      const value = JSON.stringify(intent)
      store.setItem(prefix + id, value)
      return value
    })
    schedule(id, intent, record)
  }

  function restore() {
    access(store => {
      for (let index = store.length - 1; index >= 0; index--) {
        const key = store.key(index)
        if (!key?.startsWith(prefix)) continue
        const id = Number(key.slice(prefix.length))
        if (!Number.isSafeInteger(id) || id <= 0 || key !== prefix + id || pending.has(id)) continue
        const record = store.getItem(key)
        let intent
        try { intent = JSON.parse(record) } catch { /* Discard invalid saved data. */ }
        if (!Object.hasOwn(itemStates, intent?.step?.state) || typeof intent.step.id !== 'string' || !intent.step.id
          || typeof intent.step.stateName !== 'string' || typeof intent.initialPageId !== 'string' || !intent.initialPageId
          || !Number.isSafeInteger(intent.expectedModifiedAt) || intent.expectedModifiedAt < 0 || !Number.isFinite(intent.due)) {
          store.removeItem(key)
          continue
        }
        schedule(id, intent, record)
      }
    })
  }

  async function persist(id, entry) {
    const key = prefix + id
    let retain = false
    try {
      // Another tab can replace this intent or finish it before our timer fires.
      if (entry.record && access(store => store.getItem(key) !== entry.record)) {
        resync?.()
        return
      }
      // A navigation flush may send early. On reload, replay a dispatched write
      // immediately before accepting any more clicks against its old baseline.
      if (entry.record && entry.due !== 0) {
        const dispatched = JSON.stringify({
          step: entry.step, initialPageId: entry.initialPageId, expectedModifiedAt: entry.expectedModifiedAt, due: 0,
        })
        entry.record = access(store => {
          store.setItem(key, dispatched)
          return dispatched
        }) ?? entry.record
      }
      const saved = await save(id, entry.step.id, entry.expectedModifiedAt)
      return { saved, previousModifiedAt: entry.expectedModifiedAt }
    } catch (error) {
      retain = leaving?.() && !error?.status
      if (!retain) failed(id, error)
    } finally {
      if (entry.record && !retain) access(store => {
        if (store.getItem(key) === entry.record) store.removeItem(key)
      })
      pending.delete(id)
      preview(id, null)
    }
  }

  function flush(id) {
    const entry = pending.get(id)
    if (!entry) return Promise.resolve()
    if (!entry.request) {
      clearTimeout(entry.timer)
      entry.request = persist(id, entry)
    }
    return entry.request
  }

  function flushAll() {
    return Promise.all([...pending.keys()].map(flush))
  }

  function cancelPending() {
    let cancelled = 0
    for (const [id, entry] of pending) {
      // Requests already sent may still succeed. Let persist() reconcile them.
      if (entry.request) continue
      clear(id, entry)
      cancelled++
    }
    return cancelled
  }

  return { cycle, restore, flush, flushAll, cancelPending }
}
