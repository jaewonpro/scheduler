import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apiMiddleware } from '../server/server.mjs'
import { writeCalendarDatabase } from '../test-support/calendar-fixture.mjs'

test('calendar tag exclusions compose with strict date ranges and leave unfiltered lists and detail reads intact', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'calendar-tag-filter-'))
  const dbFile = join(dir, 'calendar.sqlite')
  const archived = 'old/tag & more,+'
  const items = [
    { tagIds: [archived] },
    { tagIds: ['t1'] },
    { tagIds: ['t1', archived] },
    { tagIds: [] },
    {},
    { tagIds: ['removed'] },
    { tagIds: ['removed', archived] },
    { start: '2026-12-04T00:00:00Z', tagIds: ['t1'] },
  ].map((fields, index) => ({
    id: index + 1, title: 'Item ' + (index + 1), start: '2026-12-03T12:00:00Z', ...fields,
  }))
  await writeCalendarDatabase(dbFile, { items, tags: [{ id: archived, name: 'Archive' }, { id: 't1', name: 'Current' }] })
  const handler = apiMiddleware(dbFile)
  const server = createServer(handler)
  t.after(async () => {
    if (server.listening) await new Promise(resolve => server.close(resolve))
    await handler.close()
    await rm(dir, { recursive: true, force: true })
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const base = 'http://127.0.0.1:' + server.address().port + '/api/events'
  async function ids(excluded = [], range = {}) {
    const query = new URLSearchParams(range)
    for (const id of excluded) query.append('excludeTag', id)
    const response = await fetch(base + '?' + query)
    assert.equal(response.status, 200)
    return (await response.json()).map(item => item.id)
  }

  assert.deepEqual(await ids(), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(await ids([archived]), [2, 3, 4, 5, 6, 8])
  assert.deepEqual(await ids(['']), [1, 2, 3, 7, 8])
  assert.deepEqual(await ids([archived, 't1']), [4, 5, 6])
  assert.deepEqual(await ids([archived, 't1', '']), [])
  assert.deepEqual(await ids([archived, archived, 'missing', ''], {
    start: '2026-12-03T00:00:00Z', end: '2026-12-04T00:00:00Z',
  }), [2, 3])
  const detail = await fetch(base + '/1?' + new URLSearchParams({ excludeTag: archived }))
  assert.equal(detail.status, 200)
  assert.equal((await detail.json()).id, 1)
})
