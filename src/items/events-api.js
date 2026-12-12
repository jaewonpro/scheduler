import { toCalendarEvent } from './item-model.js'
import { connection } from './connection.js'
import { descriptionEdits } from './description-edits.js'
import { defaultVisibility } from '../../shared/event-visibility.mjs'
import { groupTagId, inheritParentGroup } from '../../shared/group-tags.mjs'

const eventsUrl = '/api/events'
const tagsUrl = '/api/tags'
let pendingWrites = Promise.resolve()
let summaryOwners = 0
let summaryController
let summarySnapshot

async function request(url, options, session = connection.session) {
  if (connection.offline) throw new Error('Disconnected. Calendar is read-only.')
  if (session !== connection.session) throw new Error('Connection interrupted. Please try again.')
  const timeout = AbortSignal.timeout(20_000)
  const signal = options?.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  let response
  try {
    response = await fetch(url, { ...options, signal })
  } catch (error) {
    if (!options?.signal?.aborted) connection.unavailable(session)
    throw error
  }
  if (!response.ok) {
    if ([502, 503, 504].includes(response.status)) connection.unavailable(session)
    const detail = await response.json().catch(() => null)
    const path = url.split('?', 1)[0]
    // Older running servers interpret "batch" as an item ID.
    if (path === eventsUrl + '/batch' && response.status === 404 && detail?.error === 'Event not found.') {
      throw new Error('Restart the calendar server to load support for bulk changes, then try again.')
    }
    const error = new Error(detail?.error || `HTTP ${response.status}`)
    error.status = response.status
    if (response.status === 404) {
      const missingEvent = detail?.error === 'Event not found.' ||
        (options?.method === 'DELETE' && detail?.error === 'A selected item no longer exists.')
      if ((/^\/api\/events\/[1-9]\d*$/.test(path) && missingEvent) ||
        (/^\/api\/tags\/[^/]+$/.test(path) && detail?.error === 'Tag not found.')) error.code = 'record_not_found'
    }
    if ((response.status === 410 && detail?.code === 'creation_deleted') ||
      (response.status === 409 && detail?.code === 'creation_key_reused')) {
      error.code = detail.code
      error.id = detail.id
    }
    if (response.status === 409 && detail?.code === 'version_conflict') {
      error.code = detail.code
      error.modifiedAt = detail.modifiedAt
    }
    if (response.status === 409 && detail?.code === 'has_children' && Number.isSafeInteger(detail.childCount)
      && detail.childCount >= 0 && typeof detail.confirmationToken === 'string' && detail.confirmationToken) {
      error.code = detail.code
      error.childCount = detail.childCount
      error.confirmationToken = detail.confirmationToken
    }
    throw error
  }
  if (response.status === 204) return
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error('The events API did not return JSON.')
  }
  try {
    return await response.json()
  } catch (error) {
    if (!options?.signal?.aborted && (timeout.aborted || error instanceof TypeError)) connection.unavailable(session)
    throw error
  }
}

// A write may be queued during a read. Return a snapshot that includes it.
async function afterWrites(read, signal) {
  let writes, result
  do {
    writes = pendingWrites
    await writes
    signal?.throwIfAborted()
    if (writes !== pendingWrites) continue
    result = await read()
    signal?.throwIfAborted()
  } while (writes !== pendingWrites)
  return result
}

export function loadItems(signal) {
  return afterWrites(() => request(eventsUrl, { signal, cache: 'no-store' }), signal)
}

export function loadItemDetails(ids, signal) {
  // Capture a copy after earlier writes and before a subsequent edit or deletion.
  const snapshot = pendingWrites.then(() => request(eventsUrl + '/details', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }), signal, cache: 'no-store',
  }))
  pendingWrites = snapshot.then(() => {}, () => {})
  return snapshot
}

export function loadTags(signal) {
  return afterWrites(() => request(tagsUrl, { signal, cache: 'no-store' }), signal)
}

export function invalidateSummaries() {
  summarySnapshot = undefined
}

// Management and the editor share the complete, unfiltered lists for their lifetimes.
export function retainSummaries(signal) {
  signal.throwIfAborted()
  if (summaryOwners++ === 0) {
    summaryController = new AbortController()
    globalThis.window?.addEventListener('focus', invalidateSummaries)
  }
  signal.addEventListener('abort', () => {
    if (--summaryOwners === 0) {
      invalidateSummaries()
      summaryController.abort()
      summaryController = undefined
      globalThis.window?.removeEventListener('focus', invalidateSummaries)
    }
  }, { once: true })
}

function readSummaries(options) {
  if (summarySnapshot) return summarySnapshot
  const readOptions = summaryController ? { ...options, signal: summaryController.signal } : options
  const pending = Promise.all([request(eventsUrl, readOptions), request(tagsUrl, readOptions)])
    .then(([items, tags]) => ({ items, tags }))
  if (summaryController) {
    summarySnapshot = pending
    pending.catch(() => {
      if (summarySnapshot === pending) invalidateSummaries()
    })
  }
  return pending
}

export function loadSummaries(signal, refresh = false) {
  if (refresh) invalidateSummaries()
  return afterWrites(() => readSummaries({ signal, cache: 'no-store' }), signal)
}

async function readItem(id, options) {
  const item = await request(`${eventsUrl}/${encodeURIComponent(id)}`, options)
  if (String(item?.id) !== String(id) || !Array.isArray(item?.descriptionPages)) {
    throw new Error('The API did not return the full item.')
  }
  return item
}

export function loadItem(id, signal) {
  return afterWrites(() => readItem(id, { signal, cache: 'no-store' }), signal)
}

export function loadTag(id, signal) {
  return afterWrites(async () => {
    const tag = await request(`${tagsUrl}/${encodeURIComponent(id)}`, { signal, cache: 'no-store' })
    if (tag?.id !== id || typeof tag.descriptionMarkdown !== 'string') {
      throw new Error('The API did not return the full tag.')
    }
    return tag
  }, signal)
}

export function loadEditorData(id, signal) {
  const options = { signal, cache: 'no-store' }
  return afterWrites(async () => {
    // Retry the complete snapshot when a scheduled write overlaps any of these reads.
    const [summaries, item] = await Promise.all([
      readSummaries(options),
      id == null ? null : readItem(id, options),
    ])
    return { ...summaries, item }
  }, signal)
}

export function eventSource(reportError, receiveTags, getExcludedTags = () => []) {
  let controller
  let requestedExclusions = []
  return {
    // A narrower filter can use the records already fetched or currently in flight.
    needsTagRefetch(excludedTagIds) {
      const excluded = new Set(excludedTagIds)
      return requestedExclusions.some(id => !excluded.has(id))
    },
    cancel() {
      controller?.abort()
      controller = undefined
      requestedExclusions = []
    },
    async events({ start, end }) {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      requestedExclusions = [...new Set(getExcludedTags())]
      const query = new URLSearchParams({
        start: start.toISOString(),
        end: end.toISOString(),
        range: 'overlap',
      })
      for (const id of requestedExclusions) query.append('excludeTag', id)
      try {
        const options = { signal, cache: 'no-store' }
        const [items, tags] = await afterWrites(() => Promise.all([
          request(`${eventsUrl}?${query}`, options),
          request(tagsUrl, options),
        ]), signal)
        signal.throwIfAborted()
        receiveTags(tags)
        reportError('')
        return items.map(item => toCalendarEvent(item, tags)).filter(Boolean)
      } catch (error) {
        if (!signal.aborted) reportError(`Could not load events. ${error.message}`)
        throw error
      }
    },
  }
}

function write(url, method, data, creationKey) {
  if (connection.offline) return Promise.reject(new Error('Disconnected. Calendar is read-only.'))
  // A queued write must not outlive a disconnect, even after a quick reconnect.
  const session = connection.session
  const body = JSON.stringify(data)
  invalidateSummaries()
  const result = pendingWrites.then(() => request(url, {
    method,
    headers: body === undefined ? undefined : {
      'Content-Type': 'application/json',
      ...(creationKey && { 'Idempotency-Key': creationKey }),
    },
    body,
  }, session))
  pendingWrites = result.then(() => {}, () => {})
  return result
}

function baselineVersion(version) {
  if (!Number.isSafeInteger(version) || version < 0) throw new Error('Refresh this record to get its version before making changes.')
  return version
}

function patch(url, changes, version) {
  return write(url, 'PATCH', { ...changes, expectedModifiedAt: baselineVersion(version) })
}

function remove(url, version, query = new URLSearchParams()) {
  query.set('expectedModifiedAt', String(baselineVersion(version)))
  return write(`${url}?${query}`, 'DELETE')
}

function changedFields(fields, original) {
  if (!original) return { ...fields }
  return Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
    value !== undefined && JSON.stringify(value) !== JSON.stringify(original[key])
  ))
}

export function createDraftCreation() {
  let attempt

  return async function create(url, fields, payload, update) {
    const firstSubmission = !attempt
    if (firstSubmission) {
      const key = crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
      attempt = { ...structuredClone({ fields, payload }), key }
    }
    const original = attempt
    if (!original.receipt) {
      try {
        // Keep the exact first POST through a lost response, even if the draft was edited since.
        original.request ??= write(url, 'POST', original.payload, original.key)
        original.receipt = await original.request
      } catch (error) {
        original.request = null
        // A rejected payload can be corrected. A network or server failure may follow a committed write.
        if ([400, 413, 415, 422].includes(error.status) && original === attempt) attempt = null
        throw error
      }
    }
    const saved = original.receipt
    if (firstSubmission) return saved
    const changes = changedFields(fields, original.fields)
    if (!Object.keys(changes).length) return saved
    // Preserve server defaults (e.g. inherited tags) for every field the user left alone.
    const draft = { ...saved, ...changes }
    try {
      return await update(draft, saved)
    } catch (error) {
      error.creationBaseline = saved
      error.creationDraft = draft
      throw error
    }
  }
}

export function saveItem(item, original, { items, tags, creation } = {}) {
  const { id, title, start, end, state, stateName, parentId, tagIds, visibleIn, steps, currentPageId, descriptionPages } = item
  const data = { title, start, end, parentId, tagIds, visibleIn, steps, currentPageId, descriptionPages }
  if (steps === undefined && currentPageId === undefined) Object.assign(data, { state, stateName })
  const changes = changedFields(data, id == null || !original ? null : { visibleIn: defaultVisibility, ...original })
  let tagBaseline = original?.tagIds ?? []
  let inheritGroup = false
  if (parentId != null && tagIds !== undefined && (id == null || (original && parentId !== original.parentId))) {
    const parent = items?.find(candidate => candidate.id === parentId)
    const automatic = parent && tags && inheritParentGroup(tagBaseline, parent.tagIds, tags)
    if (automatic && JSON.stringify(automatic) === JSON.stringify(tagIds)) delete changes.tagIds
    else {
      changes.tagIds = tagIds
      if (automatic && groupTagId(automatic, tags) === groupTagId(tagIds, tags)) {
        tagBaseline = automatic
        inheritGroup = true
      }
    }
  }
  if (id == null) {
    if (creation) return creation(eventsUrl, data, changes, (draft, saved) => saveItem(draft, saved, { items, tags }))
    return write(eventsUrl, 'POST', changes)
  }
  if (original && 'tagIds' in changes) {
    const before = new Set(tagBaseline)
    const after = new Set(tagIds)
    changes.tagEdits = {
      add: tagIds.filter(id => !before.has(id)),
      remove: tagBaseline.filter(id => !after.has(id)),
      ...(inheritGroup && { inheritGroup: true }),
    }
    delete changes.tagIds
  }
  if (original && 'descriptionPages' in changes) {
    changes.pageEdits = descriptionEdits(original.descriptionPages ?? [], descriptionPages)
    delete changes.descriptionPages
  }
  // A name explicitly entered for the new state may match the old state's name.
  if ('state' in changes) changes.stateName = stateName
  if (Object.keys(changes).length === 0) return Promise.resolve(original)
  return patch(`${eventsUrl}/${encodeURIComponent(id)}`, changes, (original ?? item).modifiedAt)
}

export function setItemState(id, state, stateName, expectedModifiedAt) {
  return patch(`${eventsUrl}/${encodeURIComponent(id)}?view=summary`, { state, stateName }, expectedModifiedAt)
}

export function setItemPage(id, currentPageId, expectedModifiedAt) {
  return patch(`${eventsUrl}/${encodeURIComponent(id)}?view=summary`, { currentPageId }, expectedModifiedAt)
}

export function deleteItem(id, confirmationToken, expectedModifiedAt) {
  const query = new URLSearchParams()
  if (confirmationToken) query.set('orphanChildren', confirmationToken)
  return remove(`${eventsUrl}/${encodeURIComponent(id)}`, expectedModifiedAt, query)
}

export function changeItems(batch) {
  const path = batch.action === 'delete' ? '/batch' : '/batch?view=summary'
  return write(eventsUrl + path, 'POST', batch)
}

export function saveTag(tag, original, { creation } = {}) {
  const { id, name, descriptionMarkdown, priority, color, isGroup } = tag
  const data = { name, descriptionMarkdown, priority, color, isGroup }
  if (id == null) {
    if (creation) return creation(tagsUrl, data, data, saveTag)
    return write(tagsUrl, 'POST', data)
  }
  const changes = changedFields(data, original)
  if (Object.keys(changes).length === 0) return Promise.resolve(original)
  return patch(`${tagsUrl}/${encodeURIComponent(id)}`, changes, (original ?? tag).modifiedAt)
}

export function deleteTag(id, expectedModifiedAt) {
  return remove(`${tagsUrl}/${encodeURIComponent(id)}`, expectedModifiedAt)
}

export function saveEventPosition(event, oldResource, newResource, expectedModifiedAt = event.extendedProps?.item?.modifiedAt) {
  const item = event.extendedProps?.item
  const changes = {}
  if (item && item.start == null) throw new Error('Set a start date in the editor before moving this item.')
  if (item && item.end == null) {
    const anchor = new Date(event.start)
    // The calendar exposes seconds; retain any fractional second from the raw item.
    anchor.setUTCMilliseconds(new Date(item.start).getUTCMilliseconds())
    changes.start = anchor.toISOString()
  } else {
    changes.start = event.start.toISOString()
    changes.end = event.end.toISOString()
  }
  if (oldResource?.id && newResource?.id && oldResource.id !== newResource.id) {
    changes.groupMove = { from: oldResource.id, to: newResource.id }
  }
  return patch(`${eventsUrl}/${encodeURIComponent(event.id)}?view=summary`, changes, expectedModifiedAt)
}

export function saveEventResize({ event, oldEvent, startDelta, endDelta }, previous = event.extendedProps.item) {
  // EventCalendar reports a wall-clock delta in seconds for the handle that moved.
  const field = startDelta?.seconds ? 'start' : 'end'
  const delta = startDelta?.seconds || endDelta?.seconds || 0
  // Resizing a bar rendered at zero duration can add one slot even with zero pointer delta.
  if (!delta && event[field].getTime() === oldEvent[field].getTime()) return Promise.resolve(previous)
  const original = new Date(previous[field])
  const target = new Date(event[field])
  target.setUTCMilliseconds(original.getUTCMilliseconds())

  // In a repeated hour, the callback can return the first occurrence of the wall time.
  // Keep the occurrence reached from the original instant when its wall clock matches.
  const shifted = new Date(original.getTime() + delta * 1000)
  const wallTime = date => date.getTime() - date.getTimezoneOffset() * 60_000
  const instant = wallTime(shifted) === wallTime(target) ? shifted : target
  return patch(`${eventsUrl}/${encodeURIComponent(event.id)}?view=summary`, { [field]: instant.toISOString() }, previous.modifiedAt)
}

export function cycleItemState(id, expectedModifiedAt) {
  return patch(`${eventsUrl}/${encodeURIComponent(id)}?view=summary`, { cycleState: true }, expectedModifiedAt)
}
