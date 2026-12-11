import { copyFile, mkdir, readdir } from 'node:fs/promises'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const project = fileURLToPath(new URL('../', import.meta.url))
const source = join(project, 'server')
const previewPath = 'items/descriptions/preview.mjs'
const preview = join(source, previewPath)
const sharedModules = new Map([
  [join(source, 'items', 'descriptions', 'line-endings.mjs'), join(project, 'shared', 'line-endings.mjs')],
  [join(source, 'items', 'events', 'visibility.mjs'), join(project, 'shared', 'event-visibility.mjs')],
  [join(source, 'items', 'events', 'workflow.mjs'), join(project, 'shared', 'workflow.mjs')],
  [join(source, 'items', 'tags', 'groups.mjs'), join(project, 'shared', 'group-tags.mjs')],
])

export async function packageServer(outDir) {
  for (const entry of await readdir(source, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.mjs')) continue
    const file = join(entry.parentPath, entry.name)
    if (file === preview) continue
    const destination = join(outDir, relative(source, file))
    await mkdir(dirname(destination), { recursive: true })
    await copyFile(sharedModules.get(file) ?? file, destination)
  }
  await copyFile(join(project, 'EventCalendar-LICENSE'), join(outDir, 'EventCalendar-LICENSE'))

  // Package the Markdown and HTML parsers with the server so dist runs on its own.
  await build({
    configFile: false,
    root: project,
    publicDir: false,
    build: {
      outDir,
      emptyOutDir: false,
      target: 'node22',
      lib: {
        entry: preview,
        formats: ['es'],
        fileName: () => previewPath,
      },
      license: { fileName: 'description-preview-LICENSE.txt' },
    },
  })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await packageServer(join(project, 'dist'))
}
