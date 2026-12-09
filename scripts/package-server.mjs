import { copyFile } from 'node:fs/promises'

const project = new URL('../', import.meta.url)
for (const name of ['server.mjs', 'events.mjs', 'seed.mjs', 'tags.mjs', 'storage.mjs']) {
  await copyFile(new URL('server/' + name, project), new URL('dist/' + name, project))
}
await copyFile(new URL('EventCalendar-LICENSE', project), new URL('dist/EventCalendar-LICENSE', project))
