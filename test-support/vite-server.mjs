import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'vite'

export async function createTestViteServer(t, options) {
  // Vite replaces optimized dependencies when configs differ. Never share a
  // cache with the running app or another test process.
  const cacheDir = await mkdtemp(join(tmpdir(), 'calendar-vite-'))
  let server
  t.after(async () => {
    await server?.close()
    await rm(cacheDir, { recursive: true, force: true, maxRetries: 3 })
  })
  server = await createServer({
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
    ...options,
    cacheDir,
  })
  return server
}
