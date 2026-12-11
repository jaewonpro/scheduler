import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

import { createApiHandler, frontendMiddleware, sendForbidden } from './http/index.mjs'
import { createEventOperations } from './items/events/operations.mjs'
import { createTagOperations } from './items/tags/operations.mjs'

import { calendarStore } from './storage/sqlite/store.mjs'
import { databaseFile } from './storage/files.mjs'

function parsePublicOrigin(value) {
  if (value === undefined) return undefined
  const url = URL.parse(value)
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.href !== url.origin + '/') {
    throw new Error('CALENDAR_ORIGIN must be an HTTP or HTTPS origin without credentials, path, query or fragment.')
  }
  return url.origin
}

function apiMiddleware(dbFile, { publicOrigin } = {}) {
  const store = calendarStore({ dbFile })
  const api = createApiHandler({
    publicOrigin: parsePublicOrigin(publicOrigin),
    events: createEventOperations(store),
    tags: createTagOperations(store),
    revision: store.revision,
  })
  api.ready = store
  api.close = store.close
  return api
}

function readPort() {
  const { values } = parseArgs({ options: { 
    port: { type: 'string', short: 'p' } 
  }})

  const rawPort = values.port ?? (process.env.PORT || '3000')

  if (!/^\d+$/.test(rawPort) || Number(rawPort) > 65535) 
    throw new Error(`Invalid port number:${rawPort}`)
  
  return Number(rawPort)
}

const entryFile = fileURLToPath(import.meta.url)
if (process.argv[1] && resolve(process.argv[1]) === entryFile) {
  let port
  try {
    port = readPort()

    const distDir = dirname(entryFile)
    const dbFile = databaseFile(dirname(distDir))
    const api = apiMiddleware(dbFile, { publicOrigin: process.env.CALENDAR_ORIGIN })
    await api.ready()
      
    const frontend = frontendMiddleware(distDir)
    const server = createServer((req, res) => {
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(req.headers.host || '')) {
        return sendForbidden(res)
      }
      api(req, res, () => frontend(req, res))
    })
    server.once('close', api.close)
    server.listen(port, '127.0.0.1', () => {
      console.log(`Calendar Lab is running at http://127.0.0.1:${server.address().port}/`)
    })


  } catch (error) {
    console.error(error.message)
    process.exit(1)
  }
}

export { apiMiddleware, frontendMiddleware }
