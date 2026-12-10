# Calendar

Use Node.js 22.14 or later. Run `npm ci` to install the dependencies and `npm run dev` to start the development server. The following commands build and run the standalone server.

```sh
npm run build:server
node dist/server.mjs --port 9277
```

## Storage

Both servers use `data/calendar.sqlite` by default. The standalone server looks for `data` next to `dist`. SQLite uses a rollback journal during writes.

A new database starts with no events or tags. Existing databases open with their saved items, tags, descriptions, and ID counters.

Set `CALENDAR_DB_FILE` to use a different SQLite database. Keep it outside `public` and the build output. If you previously selected a custom store using `CALENDAR_DATA_FILE`, point `CALENDAR_DB_FILE` to its existing SQLite file (for example, `work.json.sqlite`).

To back up the current calendar, stop the server cleanly and copy the database.
