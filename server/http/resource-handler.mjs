import { ApiError } from '../error.mjs'
import { sendError, sendJson, sendNotFound } from './responses.mjs'

export function createResourceHandler({ name, label, routes, parseId }) {
  const path = new RegExp(`^/api/${name}(?:/([^/]+))?/?$`)
  const { '': collection, ':id': member, ...actions } = routes

  return async function handle(req, res) {
    try {
      const url = new URL(req.url, 'http://localhost')
      const match = path.exec(url.pathname)
      if (!match) return sendNotFound(res);
      
      const segment = match[1]
      let methods = collection
      let id = null
      if (segment) {
        if (Object.hasOwn(actions, segment)) {
          methods = actions[segment]
        } else {
          id = parseId(segment)
          if (id === null) return sendError(res, 400, 'Invalid ID')
          methods = member
        }
      }

      if (!Object.hasOwn(methods, req.method)) {
        res.setHeader('Allow', Object.keys(methods).join(', '))
        return sendError(res, 405, 'Method not allowed.');
      } 

      const result = await methods[req.method]({ req, res, url, id })
      return sendJson(res, res.statusCode, result)
    } catch (error) {
      if (error instanceof ApiError) 
        return sendJson(res, error.status, { error: error.message, ...error.details })

      console.error(`${label} storage error:`, error)
      return sendJson(res, 500, { error: `Could not access the ${label.toLowerCase()} storage.` })
    }
  }
}
