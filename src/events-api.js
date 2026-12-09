import { toCalendarEvent } from './item-model.js'

const eventsUrl = '/api/events'
const tagsUrl = '/api/tags'
let pendingWrites = Promise.resolve()

async function request(url, options) {
  const response = await fetch(url, options)
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    // Older running servers interpret "batch" as an item ID.
    if (url === eventsUrl + '/batch' && response.status === 404 && detail?.error === 'Event not found.') {
      throw new Error('Restart the calendar server to load support for bulk changes, then try again.')
    }
    throw new Error(detail?.error || `HTTP ${response.status}`)
  }
  if (response.status === 204) return
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The events API did not return JSON.')
  }
  return response.json()
}

// A write may be queued during a read. Return a snapshot that includes it.
async function afterWrites(read, signal) {
  let writes, result
  do {
    writes = pendingWrites
    await writes
    signal?.throwIfAborted()
    result = await read()
    signal?.throwIfAborted()
  } while (writes !== pendingWrites)
  return result
}

export function loadItems(signal) {
  return afterWrites(() => request(eventsUrl, { signal, cache: 'no-store' }), signal)
}

export function loadTags(signal) {
  return afterWrites(() => request(tagsUrl, { signal, cache: 'no-store' }), signal)
}

export function eventSource(reportError, receiveTags) {
  let controller
  return {
    async events({ start, end }) {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      const query = new URLSearchParams({
        start: start.toISOString(),
        end: end.toISOString(),
      })
      try {
        const options = { signal, cache: 'no-store' }
        const [items, tags] = await afterWrites(() => Promise.all([
          request(`${eventsUrl}?${query}`, options),
          request(tagsUrl, options),
        ]), signal)
        receiveTags(tags)
        reportError('')
        return items.map(item => toCalendarEvent(item, tags))
      } catch (error) {
        if (!signal.aborted) reportError(`Could not load events. ${error.message}`)
        throw error
      }
    },
  }
}

function write(url, method, data) {
  const body = JSON.stringify(data)
  const result = pendingWrites.then(() => request(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body,
  }))
  pendingWrites = result.then(() => {}, () => {})
  return result
}

export function saveItem(item) {
  const { id, title, start, end, state, stateName, parentId, tagIds, descriptionPages } = item
  const data = { title, start, end, state, stateName, parentId, tagIds, descriptionPages }
  if (id == null) return write(eventsUrl, 'POST', data)
  return write(`${eventsUrl}/${encodeURIComponent(id)}`, 'PATCH', data)
}

export function deleteItem(id) {
  return write(`${eventsUrl}/${encodeURIComponent(id)}`, 'DELETE')
}

export function changeItems(batch) {
  return write(`${eventsUrl}/batch`, 'POST', batch)
}

export function saveTag(tag) {
  const { id, name, descriptionMarkdown, priority, color, isGroup } = tag
  const data = { name, descriptionMarkdown, priority, color, isGroup }
  if (id == null) return write(tagsUrl, 'POST', data)
  return write(`${tagsUrl}/${encodeURIComponent(id)}`, 'PATCH', data)
}

export function deleteTag(id) {
  return write(`${tagsUrl}/${encodeURIComponent(id)}`, 'DELETE')
}

export function saveEventPosition(event, oldResource, newResource) {
  const changes = {
    start: event.start.toISOString(),
    end: event.end.toISOString(),
  }
  if (oldResource?.id && newResource?.id && oldResource.id !== newResource.id) {
    changes.groupMove = { from: oldResource.id, to: newResource.id }
  }
  return write(`${eventsUrl}/${encodeURIComponent(event.id)}`, 'PATCH', changes)
}

export function cycleItemState(id) {
  return write(`${eventsUrl}/${encodeURIComponent(id)}`, 'PATCH', { cycleState: true })
}
