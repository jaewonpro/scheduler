import { svelte } from '@sveltejs/vite-plugin-svelte'
import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath } from 'vite'
import { apiMiddleware, frontendMiddleware } from './server/server.mjs'
import { databaseFile, sqliteFiles } from './server/storage/files.mjs'
import { clientOutputDirectories } from './scripts/build-data-path.mjs'

const project = fileURLToPath(new URL('.', import.meta.url))
const dbFile = databaseFile(project)
const storageFiles = sqliteFiles(dbFile)
const dataPaths = storageFiles.flatMap(path => [normalizePath(path), normalizePath(path) + '.*'])
const privateFiles = [
  '**/data/**', '**/server/**', '**/dist/**', '**/*.sqlite', '**/*.sqlite-{journal,shm,wal}',
  ...dataPaths,
]

function calendarApi() {
  let middlewareApi
  function attach(server) {
    const api = apiMiddleware(dbFile)
    server.middlewares.use(api)
    if (server.httpServer) server.httpServer.once('close', () => api.close())
    else middlewareApi = api
  }
  return {
    name: 'calendar-api',
    configureServer: attach,
    configurePreviewServer(server) {
      attach(server)
      const [output] = clientOutputDirectories(server.config)
      server.middlewares.use(frontendMiddleware(output))
    },
    // Vite's dev middleware mode has no HTTP server of its own.
    closeBundle() { return middlewareApi?.close() },
  }
}

export default defineConfig({
  build: { license: { fileName: 'assets/third-party-licenses.txt' } },
  plugins: [
    svelte(),
    calendarApi(),
  ],
  server: {
    fs: {
      // A custom deny list replaces Vite's defaults.
      deny: [
        '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
        ...privateFiles,
      ],
    },
    watch: { ignored: dataPaths },
  },
})
