import { writable } from 'svelte/store'

const state = writable({ offline: false, checking: false })
let offline = false
let monitor
let probe
let timer
let revision
let session = 0

function schedule() {
  clearTimeout(timer)
  if (monitor && !monitor.page.document.hidden) {
    timer = setTimeout(poll, offline ? 30_000 : 15_000)
  }
}

function unavailable(requestSession = session) {
  if (!monitor || offline || requestSession !== session) return
  // A status request sent before a failed edit may still be on its way back.
  probe?.controller.abort()
  probe = undefined
  session++
  offline = true
  state.set({ offline, checking: false })
  schedule()
  monitor.onOffline()
}

async function readStatus(controller) {
  const timeout = setTimeout(() => controller.abort(), 5_000)
  try {
    const response = await fetch('/api/status', { cache: 'no-store', signal: controller.signal })
    if (!response.ok) return null
    const data = await response.json()
    return typeof data?.revision === 'string' && data.revision ? data.revision : null
  } catch {
    return null
  } finally {
    clearTimeout(timeout)
  }
}

function check(manual = true) {
  if (!monitor) return Promise.resolve(false)
  if (probe) return probe.result
  clearTimeout(timer)
  const controller = new AbortController()
  const showProgress = manual || offline
  if (showProgress) state.set({ offline, checking: true })
  const result = readStatus(controller).then(next => {
    if (probe?.controller !== controller) return false
    probe = undefined
    if (next === null) {
      if (!offline) unavailable()
      else {
        state.set({ offline, checking: false })
        schedule()
      }
      return false
    }
    const recovered = offline
    const changed = revision !== undefined && next !== revision
    revision = next
    offline = false
    if (showProgress) state.set({ offline, checking: false })
    schedule()
    if (recovered || changed) monitor.onRefresh(recovered)
    return true
  })
  probe = { controller, result }
  return result
}

function poll() {
  clearTimeout(timer)
  if (monitor && !monitor.page.document.hidden) check(false)
}

function start({ onOffline, onRefresh }, page = window) {
  monitor = { onOffline, onRefresh, page }
  page.document.addEventListener('visibilitychange', poll)
  page.addEventListener('online', poll)
  page.addEventListener('offline', poll)
  poll()
  return () => {
    page.document.removeEventListener('visibilitychange', poll)
    page.removeEventListener('online', poll)
    page.removeEventListener('offline', poll)
    clearTimeout(timer)
    probe?.controller.abort()
    probe = monitor = revision = undefined
    session++
    offline = false
    state.set({ offline, checking: false })
  }
}

export const connection = {
  subscribe: state.subscribe, check, start, unavailable,
  get offline() { return offline },
  get session() { return session },
}
