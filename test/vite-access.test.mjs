import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { isFileLoadingAllowed, normalizePath } from 'vite'
import { createTestViteServer } from '../test-support/vite-server.mjs'

test('the dev server serves Vite browser modules and protects Calendar files', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const server = await createTestViteServer(t, {
    root,
    server: { host: '127.0.0.1', port: 0, watch: null },
  })
  await server.listen()
  const base = 'http://127.0.0.1:' + server.httpServer.address().port
  await Promise.all(['/@vite/client', '/@vite/env'].map(async path => {
    // A blocked module can fall back to index.html with HTTP 200.
    const response = await fetch(base + path)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /javascript/, path)
    await response.body.cancel()
  }))
  for (const file of ['dist/index.html', 'server/server.mjs', 'data/calendar.sqlite', 'data/backup.json']) {
    const path = normalizePath(resolve(root, file))
    assert.equal(isFileLoadingAllowed(server.environments.client.config, path), false, file)
  }
})
