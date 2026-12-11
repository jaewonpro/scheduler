import { isDeepStrictEqual } from 'node:util'

import { ApiError } from '../../error.mjs'
import { creationRequest, findCreation, rememberCreation } from '../creation-receipts.mjs'
import { normalizeLineEndings } from '../descriptions/line-endings.mjs'
import { nextModifiedAt, requireDeletionVersion, requireVersion } from '../versioning.mjs'

const defaults = { descriptionMarkdown: '', priority: 0, color: '#14b8a6', isGroup: false }

export function createTagOperations({ read, write }) {
  return {
    list(ids) {
      return read(store => store.listTags(ids))
    },
    get(id) {
      return read(store => requireTag(store.getTag(id)))
    },
    create(changes, { idempotencyKey } = {}) {
      const creation = creationRequest(idempotencyKey, changes)
      return write(store => createTag(store, changes, creation))
    },
    update(id, { expectedModifiedAt, ...changes }) {
      return write(store => updateTag(store, id, changes, expectedModifiedAt))
    },
    delete(id, expectedModifiedAt) {
      return write(store => {
        const tag = requireTag(store.listTags([id])[0])
        requireDeletionVersion(expectedModifiedAt)
        requireVersion(tag, expectedModifiedAt)
        store.removeTagFromEvents(id)
        store.deleteTag(id)
      })
    },
  }
}

function applyTagChanges(previous, changes) {
  const tag = { ...previous, ...changes }
  if (typeof tag.name !== 'string' || !tag.name.trim()) throw new ApiError(400, 'A tag name is required.')
  if (typeof tag.descriptionMarkdown !== 'string') throw new ApiError(400, 'The tag description must be text.')
  if (!Number.isSafeInteger(tag.priority)) throw new ApiError(400, 'Tag priority must be an integer.')
  if (typeof tag.isGroup !== 'boolean') throw new ApiError(400, 'isGroup must be a boolean.')
  if (typeof tag.color !== 'string' || !/^#[\da-f]{6}$/i.test(tag.color)) {
    throw new ApiError(400, 'Use a six-digit hex color for the tag.')
  }
  tag.name = tag.name.trim()
  tag.descriptionMarkdown = normalizeLineEndings(tag.descriptionMarkdown)
  return tag
}

function requireTag(tag) {
  if (!tag) throw new ApiError(404, 'Tag not found.')
  return tag
}

function updateTag(store, id, changes, expectedModifiedAt) {
  const previous = requireTag(store.getTag(id))
  requireVersion(previous, expectedModifiedAt)
  const tag = applyTagChanges(previous, changes)
  if (isDeepStrictEqual(tag, previous)) return previous
  if (tag.isGroup && !previous.isGroup) {
    const itemId = store.groupPromotionConflict(id)
    if (itemId != null) {
      throw new ApiError(409, `Item #${itemId} already has a group. Remove that group or “${tag.name}” from the item before promoting this tag.`)
    }
  }
  tag.modifiedAt = nextModifiedAt(previous)
  store.putTag(tag)
  return tag
}

function createTag(store, changes, creation) {
  const assigned = findCreation(store, 'tag', creation)
  if (assigned) return applyTagChanges({ ...defaults, ...assigned }, changes)
  const lastId = store.counter('tag')
  if (lastId >= Number.MAX_SAFE_INTEGER) throw new ApiError(409, 'There are no more tag IDs available.')
  const nextId = lastId + 1
  const tag = applyTagChanges({ ...defaults, id: 't' + nextId }, changes)
  tag.modifiedAt = nextModifiedAt()
  store.putTag(tag)
  store.setCounter('tag', nextId)
  rememberCreation(store, 'tag', creation, { id: tag.id, modifiedAt: tag.modifiedAt })
  return tag
}

