import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'

import { ApiError, readJsonChanges, readJsonFile, readRecords, withWriteLock, writeRecords } from './storage.mjs'

const fields = new Set(['name', 'descriptionMarkdown', 'priority', 'color', 'visibleIn', 'isGroup'])
const defaultVisibility = { month: true, week: true, day: true }
const defaults = { descriptionMarkdown: '', priority: 0, color: '#14b8a6', visibleIn: defaultVisibility, isGroup: false }

function applyChanges(previous, changes) {
  const tag = { ...previous, ...changes }
  if (typeof tag.name !== 'string' || !tag.name.trim()) throw new ApiError(400, 'A tag name is required.')
  if (typeof tag.descriptionMarkdown !== 'string') throw new ApiError(400, 'The tag description must be text.')
  if (!Number.isSafeInteger(tag.priority)) throw new ApiError(400, 'Tag priority must be an integer.')
  if (typeof tag.isGroup !== 'boolean') throw new ApiError(400, 'isGroup must be a boolean.')
  if (typeof tag.color !== 'string' || !/^#[\da-f]{6}$/i.test(tag.color)) {
    throw new ApiError(400, 'Use a six-digit hex color for the tag.')
  }
  if ('visibleIn' in changes) {
    const visibility = changes.visibleIn
    if (!visibility || typeof visibility !== 'object' || Array.isArray(visibility)
      || Object.entries(visibility).some(([view, value]) => !Object.hasOwn(defaultVisibility, view) || typeof value !== 'boolean')) {
      throw new ApiError(400, 'Tag visibility supports month, week, and day as boolean values.')
    }
    tag.visibleIn = { ...previous.visibleIn, ...visibility }
  }
  tag.name = tag.name.trim()
  return tag
}

async function readStoredTags(dataFile) {
  try {
    return await readRecords(dataFile)
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
}

export async function readTags(dataFile) {
  const tags = await readStoredTags(dataFile)
  return tags.map(tag => ({ ...defaults, ...tag, visibleIn: { ...defaultVisibility, ...tag.visibleIn } }))
}

async function removeTagAssignments(eventsFile, id) {
  let store
  try {
    store = await readJsonFile(eventsFile)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  const items = Array.isArray(store) ? store : store?.items
  if (!Array.isArray(items)) throw new Error('Invalid item storage.')
  let changed = false
  const updatedItems = items.map(item => {
    if (item.tagIds === undefined) return item
    if (!Array.isArray(item.tagIds)) throw new Error('Invalid item tag assignments.')
    if (!item.tagIds.includes(id)) return item
    changed = true
    return { ...item, tagIds: item.tagIds.filter(tagId => tagId !== id) }
  })
  if (!changed) return
  await writeRecords(eventsFile, Array.isArray(store) ? updatedItems : { ...store, items: updatedItems })
  return store
}

export function createTagsHandler({ dataFile, eventsFile = join(dirname(dataFile), 'events.json') }) {
  return async function handleTags(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    try {
      const url = new URL(req.url, 'http://localhost')
      const match = /^\/api\/tags(?:\/([^/]+))?\/?$/.exec(url.pathname)
      if (!match) throw new ApiError(404, 'Unknown API endpoint.')
      const id = match[1]
      const allowed = id ? ['PATCH', 'DELETE'] : ['GET', 'POST']
      if (!allowed.includes(req.method)) {
        res.setHeader('Allow', allowed.join(', '))
        throw new ApiError(405, 'Method not allowed.')
      }
      if (req.method === 'GET') {
        res.end(JSON.stringify(await readTags(dataFile)))
        return
      }
      if (req.method === 'DELETE') {
        // Hold the item lock through both writes so item validation cannot reassign the tag mid-delete.
        await withWriteLock(eventsFile, () => withWriteLock(dataFile, async () => {
          const tags = await readStoredTags(dataFile)
          const index = tags.findIndex(tag => tag.id === id)
          if (index < 0) throw new ApiError(404, 'Tag not found.')
          // Clear references first so an interruption cannot leave items pointing at a deleted tag.
          const originalStore = await removeTagAssignments(eventsFile, id)
          tags.splice(index, 1)
          try {
            await writeRecords(dataFile, tags)
          } catch (error) {
            if (originalStore) await writeRecords(eventsFile, originalStore)
            throw error
          }
        }))
        res.statusCode = 204
        res.end()
        return
      }

      const changes = await readJsonChanges(req, fields)
      const saved = await withWriteLock(dataFile, async () => {
        const tags = await readTags(dataFile)
        let tag
        if (id) {
          const index = tags.findIndex(tag => tag.id === id)
          if (index < 0) throw new ApiError(404, 'Tag not found.')
          tag = applyChanges(tags[index], changes)
          tags[index] = tag
        } else {
          tag = applyChanges({ ...defaults, id: randomUUID() }, changes)
          tags.push(tag)
        }
        await writeRecords(dataFile, tags)
        return tag
      })
      res.statusCode = id ? 200 : 201
      res.end(JSON.stringify(saved))
    } catch (error) {
      if (!(error instanceof ApiError)) console.error('Tag storage error:', error)
      res.statusCode = error instanceof ApiError ? error.status : 500
      res.end(JSON.stringify({ error: error instanceof ApiError ? error.message : 'Could not access the tag storage.' }))
    }
  }
}
