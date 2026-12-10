export function sendJson(res, status, body, contentType = 'application/json') {
  res.statusCode = status
  res.setHeader('Content-Type', contentType)
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

export function sendError(res, status, message) {
  sendJson(res, status, { error: message }, 'application/json')
}

export function sendForbidden(res) {
  sendJson(res, 403, { error: `Forbidden` }, 'application/json')
}

export function sendNotFound(res) {
  sendJson(res, 404, { error: `NotFound` }, 'application/json')
}
