import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { apiMiddleware } from '../server/server.mjs'
import { calendarStore } from '../server/storage/sqlite/store.mjs'
import { transaction } from '../server/storage/sqlite/transaction.mjs'

const success = { GET: 200, POST: 201, PATCH: 200, DELETE: 204 }

export async function writeCalendarDatabase(dbFile, { items = [], tags = [], eventCounter, tagCounter }) {
  const getStore = calendarStore({ dbFile })
  try {
    const store = await getStore()
    transaction(store.db, () => {
      store.db.exec('DELETE FROM creation_receipts; DELETE FROM events; DELETE FROM tags')
      for (const tag of tags) store.putTag(tag)
      for (const item of items) store.putEvent(item)
      store.setCounter('event', eventCounter ?? Math.max(0, ...items.map(item => item.id)))
      const tagNumbers = tags.map(tag => /^t[1-9]\d*$/.test(tag.id) ? Number(tag.id.slice(1)) : 0)
      store.setCounter('tag', tagCounter ?? Math.max(0, ...tagNumbers))
    })
  } finally {
    await getStore.close()
  }
}

export async function temporaryCalendar(t) {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-sqlite-'))
  const handles = new Set()
  t.after(async () => {
    for (const handle of handles) await handle.close()
    await rm(dir, { recursive: true, force: true })
  })

  function open(source = join(dir, 'calendar.sqlite')) {
    const handle = typeof source === 'function' ? source : apiMiddleware(source)
    handles.add(handle)
    async function request(method, url, body, expected = success[method], headers = {}) {
      const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
      Object.assign(req, { method, url, headers: { 'content-type': 'application/json', ...headers }, socket: {} })
      const res = { statusCode: 200, setHeader() {}, end(raw) { this.body = raw ? JSON.parse(raw) : undefined } }
      await handle(req, res)
      assert.ok([expected].flat().includes(res.statusCode),
        `${method} ${url} returned ${res.statusCode}: ${JSON.stringify(res.body)}`)
      return res.body
    }
    request.close = async () => {
      await handle.close()
      handles.delete(handle)
    }
    return request
  }
  return { dir, open }
}
