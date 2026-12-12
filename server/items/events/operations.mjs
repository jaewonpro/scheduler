import { isDeepStrictEqual } from 'node:util'

import { ApiError } from '../../error.mjs'

import { nextModifiedAt, requireDeletionVersion, requireVersion } from '../versioning.mjs'
import { creationRequest, findCreation, rememberCreation } from '../creation-receipts.mjs'

import { descriptionPreview } from '../descriptions/preview.mjs'
import { inheritParentGroup } from '../tags/groups.mjs'

import { applyBatch, checkBatchIds, deleteItems } from './batch.mjs'
import { applyPatch } from './edits.mjs'
import { checkParents, checkTags, fullItem, nextId, normalizeEvent, validInstant } from './model.mjs'

export function createEventOperations({ read, write }) {
  return {
    list({ start, end, overlap, excludedTagIds } = {}) {
      const range = rangeBounds(start, end)
      return read(store => store.listEvents({ ...range, overlap, excludedTagIds }))
    },
    get(id) {
      return read(store => getEvent(store, id))
    },
    details(ids) {
      if (!Array.isArray(ids)) throw new ApiError(400, 'Provide an array of item IDs.')
      checkBatchIds(ids)
      return read(store => readItems(store, ids, false))
    },
    create(changes, { idempotencyKey, summary } = {}) {
      const creation = creationRequest(idempotencyKey, changes)
      return write(store => createEvent(store, changes, creation, summary))
    },
    update(id, changes, { summary } = {}) {
      return write(store => updateEvent(store, id, changes, summary))
    },
    delete(id, expectedModifiedAt, orphanChildren) {
      requireDeletionVersion(expectedModifiedAt)
      return write(store => deleteItems(store, [id], { [id]: expectedModifiedAt }, orphanChildren))
    },
    batch(changes, { summary } = {}) {
      return write(store => {
        const ids = applyBatch(store, changes)
        return readItems(store, ids, summary)
      })
    },
  }
}

function rangeBounds(start, end) {
  if (start == null && end == null) return {}
  if ((start != null && !validInstant(start)) || (end != null && !validInstant(end))) {
    throw new ApiError(400, 'Invalid date range.')
  }
  const from = start ? Date.parse(start) : -Infinity
  const to = end ? Date.parse(end) : Infinity
  if (from >= to) throw new ApiError(400, 'Invalid date range.')
  return { from, to }
}

function assignAndCheckReferences(store, item, previousParentId, changes, tags) {
  // An editor can adjust or clear its inherited tags before saving. Its final selection wins.
  if (item.parentId !== null && item.parentId !== previousParentId) {
    const events = store.relations()
    checkParents([item], events)
    const inheritGroup = !Object.hasOwn(changes, 'tagIds') && (!changes.tagEdits || changes.tagEdits.inheritGroup)
    if (inheritGroup) {
      const parent = events.find(event => event.id === item.parentId)
      if (parent.tagIds?.length) item.tagIds = inheritParentGroup(item.tagIds, parent.tagIds, tags)
    }
  }
  checkTags([item], tags)
}

function getEvent(store, id) {
  const item = store.getEvent(id)
  if (!item) throw new ApiError(404, 'Event not found.')
  return item
}

function readItems(store, ids, summary) {
  if (!ids.length) return []
  if (summary) {
    const records = new Map(store.listEvents({ ids }).map(item => [item.id, item]))
    return ids.map(id => records.get(id))
  }
  const items = store.getEvents(ids)
  if (items.length !== ids.length) throw new ApiError(404, 'A selected item no longer exists.')
  return items
}

function createEvent(store, changes, creation, summary) {
  const assigned = findCreation(store, 'event', creation)
  if (assigned) {
    // Return the original creation response even if this item has been edited since.
    const item = fullItem({ ...normalizeEvent({ ...changes, ...assigned }), modifiedAt: assigned.modifiedAt })
    if (!summary) return item
    const { descriptionPages, ...fields } = item
    const page = descriptionPages.find(page => page.id === item.currentPageId)
    return { ...fields, descriptionPreview: descriptionPreview([page]) }
  }

  const id = nextId(store.counter('event'))
  const event = normalizeEvent({ ...changes, id, createdAt: new Date().toISOString() })
  assignAndCheckReferences(store, event, null, changes, store.listTags())
  event.modifiedAt = nextModifiedAt()
  store.putEvent(event)
  store.setCounter('event', id)
  rememberCreation(store, 'event', creation, {
    id, createdAt: event.createdAt, modifiedAt: event.modifiedAt,
    ...(!Object.hasOwn(changes, 'tagIds') && event.tagIds.length > 0 && { tagIds: event.tagIds }),
  })
  return summary ? store.getEventSummary(id) : fullItem(event)
}

function updateEvent(store, id, changes, summary) {
  const previous = getEvent(store, id)
  const { expectedModifiedAt, ...patch } = changes
  requireVersion(previous, expectedModifiedAt)
  const tags = store.listTags()
  const event = applyPatch(previous, patch, tags)
  assignAndCheckReferences(store, event, previous.parentId, patch, tags)
  const previousValues = normalizeEvent(fullItem(previous), { allowMissingStart: true })
  if (isDeepStrictEqual(previousValues, event)) return summary ? store.getEventSummary(id) : previous
  event.modifiedAt = nextModifiedAt(previous)
  store.putEvent(event, previous)
  return summary ? store.getEventSummary(id) : fullItem(event)
}
