import { createHash } from 'node:crypto'
import { ApiError } from '../../error.mjs'
import { checkParents, checkTags, eventFields, itemId, nextId, normalizeDates, normalizeEvent, normalizeInstant } from './model.mjs'
import { groupIdSet, groupTagId, withItemGroup } from '../tags/groups.mjs'
import { nextModifiedAt, requireVersion } from '../versioning.mjs'

const moveFields = new Set(['id', 'start', 'end', 'originalStart', 'originalEnd', 'expectedModifiedAt'])
const copyFields = new Set([...eventFields, 'id', 'createdAt', 'modifiedAt'])

export function checkBatchIds(ids) {
  if (ids.some(id => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw new ApiError(400, 'Choose distinct positive integer item IDs.')
  }
}

export function deleteItems(store, ids, expectedVersions, orphanChildren) {
  if (orphanChildren !== undefined && typeof orphanChildren !== 'string') {
    throw new ApiError(400, 'Use the confirmation token returned for this deletion.')
  }
  if (!expectedVersions || typeof expectedVersions !== 'object' || Array.isArray(expectedVersions)
    || Object.keys(expectedVersions).length !== ids.length || ids.some(id => !Object.hasOwn(expectedVersions, id))) {
    throw new ApiError(400, 'Provide an expected version for each selected item.')
  }
  const selected = new Set(ids)
  const relations = store.relations(ids, true)
  const selectedItems = relations.filter(item => selected.has(item.id))
  if (selectedItems.length !== selected.size) throw new ApiError(404, 'A selected item no longer exists.')
  for (const item of selectedItems) requireVersion(item, expectedVersions[item.id])
  const children = relations.filter(item => !selected.has(item.id) && selected.has(item.parentId))
  if (children.length || orphanChildren !== undefined) {
    const selectedIds = [...selected].sort((a, b) => a - b)
    const links = children.map(item => [item.id, item.parentId]).sort(([a], [b]) => a - b)
    const confirmationToken = createHash('sha256').update(JSON.stringify([selectedIds, links])).digest('base64url')
    if (orphanChildren !== confirmationToken) {
      const message = children.length
        ? `Confirm deletion to leave ${children.length} ${children.length === 1 ? 'child' : 'children'} without a parent.`
        : 'The child assignments changed. Confirm deletion again.'
      throw new ApiError(409, message, { code: 'has_children', childCount: children.length, confirmationToken })
    }
  }
  for (const child of children) {
    store.setParent(child.id, null, nextModifiedAt(child))
  }
  for (const id of ids) store.deleteEvent(id)
}

export function applyBatch(store, request) {
  const { action, ids, entries, expectedVersions, orphanChildren } = request
  const fieldCount = action === 'delete' ? 3 + Number('orphanChildren' in request) : 2
  if (!['move', 'copy', 'delete'].includes(action) || Object.keys(request).length !== fieldCount) {
    throw new ApiError(400, 'Choose one batch action and its items.')
  }
  if (action === 'delete') {
    if (!Array.isArray(ids) || !ids.length) throw new ApiError(400, 'Choose items to delete.')
    checkBatchIds(ids)
    deleteItems(store, ids, expectedVersions, orphanChildren)
    return []
  }

  const supported = action === 'move' ? moveFields : copyFields
  if (!Array.isArray(entries) || !entries.length || entries.some(entry => !entry || typeof entry !== 'object'
    || Array.isArray(entry) || Object.keys(entry).some(key => !supported.has(key)))) {
    throw new ApiError(400, 'Provide item entries with supported fields.')
  }
  const entryIds = entries.map(entry => entry.id)
  checkBatchIds(entryIds)
  if (action === 'move') {
    const existing = new Map(store.relations(entryIds).map(item => [item.id, item]))
    for (const entry of entries) {
      const item = existing.get(entry.id)
      if (!item) throw new ApiError(404, 'A selected item no longer exists.')
      requireVersion(item, entry.expectedModifiedAt)
      const original = normalizeDates(entry.originalStart, entry.originalEnd, { scheduled: true })
      const target = normalizeDates(entry.start, entry.end, { scheduled: true })
      if ((target.end === null) !== (original.end === null)) {
        throw new ApiError(400, 'A calendar move must keep the same date fields.')
      }
      if (normalizeInstant(item.start) !== original.start || normalizeInstant(item.end) !== original.end) {
        throw new ApiError(409, 'A selected item has moved. Select it again to use its current dates.')
      }
      if (target.start !== original.start || target.end !== original.end) {
        store.setEventDates(item.id, target.start, target.end, nextModifiedAt(item))
      }
    }
    return entryIds
  }

  const newIds = new Map()
  let lastId = store.counter('event')
  for (const entry of entries) {
    lastId = nextId(lastId)
    newIds.set(entry.id, lastId)
  }
  const createdAt = new Date().toISOString()
  const tags = store.listTags()
  const groups = groupIdSet(tags)
  const existing = entries.some(entry => entry.parentId != null) ? store.relations() : []
  const existingIds = new Set(existing.map(item => item.id))
  const copies = entries.map(entry => {
    const parent = itemId(entry.parentId)
    if (parent !== null && !newIds.has(parent) && !existingIds.has(parent)) {
      throw new ApiError(400, 'The selected parent does not exist.')
    }
    const copy = normalizeEvent({ ...entry, id: newIds.get(entry.id), createdAt, parentId: newIds.get(parent) ?? entry.parentId }, { scheduled: true })
    // Clipboard snapshots may predate the one-group rule.
    copy.tagIds = withItemGroup(copy.tagIds, groupTagId(copy.tagIds, groups), groups)
    copy.modifiedAt = nextModifiedAt()
    return copy
  })
  checkParents(copies, existing)
  checkTags(copies, tags)
  for (const copy of copies) store.putEvent(copy)
  store.setCounter('event', lastId)
  return copies.map(copy => copy.id)
}
