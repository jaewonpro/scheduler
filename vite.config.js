import { svelte } from '@sveltejs/vite-plugin-svelte'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, normalizePath } from 'vite'
import { apiMiddleware, eventFile, frontendMiddleware, tagFile } from './server/server.mjs'

const project = fileURLToPath(new URL('.', import.meta.url))
const dataFile = eventFile(project)
const dataPaths = [dataFile, tagFile(dataFile)].flatMap(path => [normalizePath(path), normalizePath(path) + '.*'])
const privateFiles = [
  '**/data/**', '**/server/**', '**/dist/**',
  ...dataPaths,
]

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'calendar-api',
      configureServer(server) {
        server.middlewares.use(apiMiddleware(dataFile))
      },
      configurePreviewServer(server) {
        server.middlewares.use(apiMiddleware(dataFile))
        server.middlewares.use(frontendMiddleware(resolve(server.config.root, server.config.build.outDir)))
      },
    },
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
