import { ApiError } from '../error.mjs'

const jsonLimit = 2 * 1024 * 1024

export async function readValidatedJson(req, fields, preconditionBytes) {
  // INFO: content type be json
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new ApiError(415, 'Use application/json.')
  }

  let bytes = 0
  const chunks = []
  // A guarded patch can carry both the old and new values plus edit metadata.
  const wireLimit = preconditionBytes ? 3 * jsonLimit : jsonLimit
  for await (const chunk of req) {
    bytes += chunk.length
    if (bytes > wireLimit) throw new ApiError(413, 'The submitted data is too large.')
    chunks.push(chunk)
  }

  let changes
  try {
    changes = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError(400, 'Provide a JSON object.')
  }

  if (
    !changes || 
    typeof changes !== 'object' || 
    Array.isArray(changes) || 
    !Object.keys(changes).length || 
    Object.keys(changes).some(key => !fields.has(key))
  ) 
    throw new ApiError(400, 'Provide an object with supported fields.')
  

  if (bytes > jsonLimit && bytes - preconditionBytes(changes) > jsonLimit) {
    throw new ApiError(413, 'The submitted data is too large.')
  }

  return changes
}
