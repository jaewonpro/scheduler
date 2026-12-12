# Calendar

Use Node.js 22.14 or later. Run `npm ci` to install the dependencies and `npm run dev` to start the development server. The following commands build and run the standalone server.

```sh
npm run build:server
node dist/server.mjs --port 9277
```

## Authenticated reverse proxy

Set `CALENDAR_ORIGIN` when starting the standalone server behind an HTTPS proxy.

```sh
CALENDAR_ORIGIN=https://tasks.jaewon.pro node dist/server.mjs --port 9277
```

Authenticate all routes, including `/api/*`, and forward them to `http://127.0.0.1:9277` with `Host: 127.0.0.1:9277`. Preserve the browser's `Origin` header. The server stays bound to loopback and checks the supplied origin on POST, PATCH and DELETE against the configured public origin. It ignores `X-Forwarded-*` for this check. Without `CALENDAR_ORIGIN`, the expected origin comes from the direct connection and Host header.

## Android app

Both variants of the sibling `CalendarApp` Android Studio project open `https://tasks.jaewon.pro/` and allow the HTTPS sign-in redirect to `auth.jaewon.pro`. Sign in inside the app. The WebView has its own browser storage.

### Passkeys

The Android app uses WebView's app-mode WebAuthn support. The authentication service uses `auth.jaewon.pro` as its relying party ID.

1. Serve [assetlinks.json](deploy/assetlinks.json) publicly at `https://auth.jaewon.pro/.well-known/assetlinks.json` with HTTP 200 and `Content-Type: application/json`. Exempt only this file from sign-in and redirects.
2. Keep the existing web origin in the authentication service's WebAuthn verifier and allow the Android origins below. Keep Calendar's `CALENDAR_ORIGIN` set to `https://tasks.jaewon.pro`.

| Build | WebAuthn origin |
| --- | --- |
| Release on Android 16 (RSA) | `android:apk-key-hash:Fs9WvMDO7-qk1FlUxPwwKbTj-3OTogmZdtgR7LF6qxA` |
| Release on Android 17 and later (ML-DSA-87) | `android:apk-key-hash:fFXcekxl3jJhMAGxwLdRJxQyHQhIkl_DKyWug0Jl3a4` |
| Debug during migration | `android:apk-key-hash:DZNIfFjBp0ZmzFlV9FcnR5dUcO9w0amWaJKScgyR9wM` |

The release APK uses [Android's hybrid signing scheme](https://source.android.com/docs/security/features/apksigning/v3-2). Android 17 treats the post-quantum key as the current identity and the hybrid EC key as a previous signer. Android 16 uses the RSA fallback.

Keep both relations in the published file. On the Pixel 7 Pro, Google Password Manager returned error 50152 with `common.get_login_creds` alone. Sign-in succeeded after adding `common.handle_all_urls`.

After switching all installations to the release build, remove the debug fingerprint beginning with `0D:93:48:7C` from the published file and the matching debug origin from the verifier.

### LAN testing

For separate LAN browser testing, `npm run dev:android` serves `http://192.168.1.21:9277/`. Use a trusted LAN and stop the server with Ctrl+C when finished. It exposes source files and the editable calendar over unauthenticated HTTP.

## Storage

Both servers use `data/calendar.sqlite` by default. The standalone server looks for `data` next to `dist`. SQLite uses a rollback journal during writes.

A new database starts with no events or tags. Existing databases open with their saved items, tags, descriptions, and ID counters.

The API returns item and tag descriptions with LF line endings and converts CRLF or CR to LF when saving Markdown. Reading older notes leaves their stored text and modification timestamps untouched. Blank lines and trailing spaces are preserved.

Calendar views request `GET /api/events` with `start`, `end`, and `range=overlap`. This returns items that overlap the requested interval, including items that span the entire view. A start-only or due-only item belongs to the interval when its timestamp falls on or after `start` and before `end`. Omitting `range=overlap` keeps the API's strict endpoint matching.

Set `CALENDAR_DB_FILE` to use a different SQLite database. Keep it outside `public` and the build output. If you previously selected a custom store using `CALENDAR_DATA_FILE`, point `CALENDAR_DB_FILE` to its existing SQLite file (for example, `work.json.sqlite`).

To back up the current calendar, stop the server cleanly and copy the database.
