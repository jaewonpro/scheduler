import { readFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

import { sendError, sendForbidden, sendNotFound } from './responses.mjs'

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
      return sendForbidden(res)
    }

    const path = req.url.split('?', 1)[0]
    const file = path === '/' ? '/index.html' : path
    if (
      file !== '/index.html' && 
      file !== '/calendar.svg' && 
      !/^\/assets\/[\w.-]+$/.test(file)
    ) return sendNotFound(res)
    
    try {
      const body = await readFile(join(dist, file))
      res.writeHead(200, {
        'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
        'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff',
      })
      res.end(req.method === 'HEAD' ? undefined : body)
    } catch (error) {
      if (
        error.code === 'ENOENT' || 
        error.code === 'EISDIR' || 
        error.code === 'ENOTDIR'
      ) return sendNotFound(res)
      
      console.error(error)
      sendError(res, 500, 'Unable to read the requested file')
    }
  }
}
