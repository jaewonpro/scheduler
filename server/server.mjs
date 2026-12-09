import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createEventsHandler } from './events.mjs'
import { seedEvents } from './seed.mjs'
import { createTagsHandler } from './tags.mjs'

export function eventFile(projectRoot) {
  return resolve(process.env.CALENDAR_DATA_FILE || join(projectRoot, 'data', 'events.json'))
}

export function tagFile(dataFile) {
  return join(dirname(dataFile), 'tags.json')
}

function sendError(res, status, error) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify({ error }))
}

export function apiMiddleware(dataFile) {
  const tagsFile = tagFile(dataFile)
  const events = createEventsHandler({ dataFile, seedEvents, tagsFile })
  const tags = createTagsHandler({ dataFile: tagsFile, eventsFile: dataFile })
  return (req, res, next) => {
    const path = req.url.split('?', 1)[0]
    if (path !== '/api' && !path.startsWith('/api/')) return next()

    if (['POST', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.headers.origin
      const expectedOrigin = (req.socket.encrypted ? 'https://' : 'http://') + req.headers.host
      if ((origin && origin !== expectedOrigin) || req.headers['sec-fetch-site'] === 'cross-site') {
        return sendError(res, 403, 'Cross-origin event changes are forbidden')
      }
    }
    return (path === '/api/tags' || path.startsWith('/api/tags/') ? tags : events)(req, res)
  }
}

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}

export function frontendMiddleware(dist) {
  return async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD')
      return sendError(res, 405, 'Method not allowed')
    }
    const path = req.url.split('?', 1)[0]
    const file = path === '/' ? '/index.html' : path
    if (file !== '/index.html' && file !== '/calendar.svg' && !/^\/assets\/[\w.-]+$/.test(file)) {
      return sendError(res, 404, 'File not found')
    }
    try {
      const body = await readFile(join(dist, file))
      res.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
        'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'EISDIR' || error.code === 'ENOTDIR') {
        return sendError(res, 404, 'File not found')
      }
      console.error(error)
      sendError(res, 500, 'Unable to read the requested file')
    }
  }
}

const entryFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === entryFile) {
  const dist = dirname(entryFile)
  const api = apiMiddleware(eventFile(dirname(dist)))
  const frontend = frontendMiddleware(dist)
  const server = createServer((req, res) => {
    if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || '')) {
      return sendError(res, 403, 'Use a loopback hostname')
    }
    api(req, res, () => frontend(req, res))
  })
  server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => {
    console.log(`Calendar Lab is running at http://127.0.0.1:${server.address().port}/`)
  })
}
