import { writable } from 'svelte/store'

export const toasts = writable([])
const timers = new Map()
let nextId = 0

function stopTimer(id) {
  clearTimeout(timers.get(id))
  timers.delete(id)
}

export function dismissToast(id) {
  if (id == null) return
  stopTimer(id)
  toasts.update(current => current.filter(notice => notice.id !== id))
}

export function showToast(message, kind = 'status', action = null) {
  if (!message) return
  const id = ++nextId
  toasts.update(current => {
    const duplicate = current.find(notice => !action && !notice.action && notice.kind === kind && notice.message === message)
    if (duplicate) stopTimer(duplicate.id)
    return [...current.filter(notice => notice !== duplicate), { id, message, kind, action }]
  })
  if (!action) timers.set(id, setTimeout(() => dismissToast(id), kind === 'status' ? 3500 : 6500))
  return id
}
