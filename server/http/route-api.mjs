import { descriptionPreconditionBytes } from '../items/descriptions/edits.mjs'
import { eventFields, itemId } from '../items/events/model.mjs'
import { readVersionQuery } from '../items/versioning.mjs'

import { readValidatedJson } from './body-parser.mjs'
import { createResourceHandler } from './resource-handler.mjs'
import { sendForbidden } from './responses.mjs'

const eventPatchFields = new Set([...eventFields, 'cycleState', 'groupMove', 'expectedState', 'tagEdits', 'pageEdits', 'expectedModifiedAt'])
const batchFields = new Set(['action', 'ids', 'entries', 'orphanChildren', 'expectedVersions'])
const detailFields = new Set(['ids'])
const tagFields = new Set(['name', 'descriptionMarkdown', 'priority', 'color', 'isGroup'])
const tagPatchFields = new Set([...tagFields, 'expectedModifiedAt'])

function createEventsHandler(events) {
  return createResourceHandler({
    name: 'events',
    label: 'Event',
    parseId: itemId,
    routes: {
      '': {
        GET({ url }) {
          return events.list({
            start: url.searchParams.get('start'),
            end: url.searchParams.get('end'),
            overlap: url.searchParams.get('range') === 'overlap',
            excludedTagIds: url.searchParams.getAll('excludeTag'),
          })
        },
        async POST({ req, res, url }) {
          const changes = await readValidatedJson(req, eventFields)
          const result = await events.create(changes, {
            idempotencyKey: req.headers['idempotency-key'],
            summary: url.searchParams.get('view') === 'summary',
          })
          res.statusCode = 201
          return result
        },
      },
      ':id': {
        GET({ id }) {
          return events.get(id)
        },
        async PATCH({ req, id, url }) {
          const changes = await readValidatedJson(req, eventPatchFields, descriptionPreconditionBytes)
          return events.update(id, changes, { summary: url.searchParams.get('view') === 'summary' })
        },
        async DELETE({ res, id, url }) {
          const expected = readVersionQuery(url.searchParams.getAll('expectedModifiedAt'))
          const token = url.searchParams.get('orphanChildren') ?? undefined
          await events.delete(id, expected, token)
          res.statusCode = 204
        },
      },
      batch: {
        async POST({ req, res, url }) {
          const changes = await readValidatedJson(req, batchFields)
          const items = await events.batch(changes, { summary: url.searchParams.get('view') === 'summary' })
          if (changes.action === 'copy') res.statusCode = 201
          return { items }
        },
      },
      details: {
        async POST({ req }) {
          const { ids } = await readValidatedJson(req, detailFields)
          return events.details(ids)
        },
      },
    },
  })
}

function createTagsHandler(tags) {
  return createResourceHandler({
    name: 'tags',
    label: 'Tag',
    parseId(segment) {
      try {
        return decodeURIComponent(segment)
      } catch {
        return null
      }
    },
    routes: {
      '': {
        GET({ url }) {
          const ids = url.searchParams.getAll('ids')
          const selected = ids.length ? ids.flatMap(value => value.split(',')) : undefined
          return tags.list(selected)
        },
        async POST({ req, res }) {
          const changes = await readValidatedJson(req, tagFields)
          const tag = await tags.create(changes, { idempotencyKey: req.headers['idempotency-key'] })
          res.statusCode = 201
          return tag
        },
      },
      ':id': {
        GET({ id }) {
          return tags.get(id)
        },
        async PATCH({ req, id }) {
          const changes = await readValidatedJson(req, tagPatchFields)
          return tags.update(id, changes)
        },
        async DELETE({ res, url, id }) {
          await tags.delete(id, readVersionQuery(url.searchParams.getAll('expectedModifiedAt')))
          res.statusCode = 204
        },
      },
    },
  })
}

export function createApiHandler({ events, tags, revision, publicOrigin }) {
  const handleEvents = createEventsHandler(events)
  const handleTags = createTagsHandler(tags)
  const handleStatus = createResourceHandler({
    name: 'status',
    label: 'Calendar',
    routes: {
      '': {
        async GET() {
          return { revision: await revision() }
        },
      },
    },
  })

  return function middleware(req, res, next) {
    const path = req.url.split('?', 1)[0]
    if (path !== '/api' && !path.startsWith('/api/')) return next()

    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin
      const expectedOrigin = publicOrigin ?? ((req.socket.encrypted ? 'https://' : 'http://') + req.headers.host)
      if ((origin !== undefined && origin !== expectedOrigin) || req.headers['sec-fetch-site'] === 'cross-site') {
        return sendForbidden(res)
      }
    }
    if (path === '/api/status' || path === '/api/status/') return handleStatus(req, res)
    if (path === '/api/tags' || path.startsWith('/api/tags/')) return handleTags(req, res)
    return handleEvents(req, res)
  }
}
