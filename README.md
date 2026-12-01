# Tally

A small, mobile-first PWA for tracking usage of things you want to cut back on (cigarettes, drinks, anything), with limits, warnings and gradually tapering limits. Data is end-to-end encrypted: the server stores only ciphertext.

Runs entirely on the Cloudflare free tier: one Worker (API + static assets) and one D1 database.

## Features

- A list of trackers. Each one has a log screen with a calculator-style numpad. The amount is a plain number (default 1), and you choose the unit.
- Daily and weekly limits. A meter shows progress, the Log button warns you before you cross a limit, and you get an alert when you do.
- Tapering limits: "start at 20, reduce by 1 every 3 days, down to 0".
- Trends: daily, weekly and monthly totals with rolling averages and the limit line, plus a time-of-day breakdown.
- History, with delete and undo.
- Offline-first. Entries are saved on the device and sync when online.

## Encryption model

- Each account has a random AES-256-GCM **data key**, generated on the first device. Every record (tracker or entry) is encrypted with it before upload, with the record ID bound in as authenticated data. The server can't tell trackers from entries.
- The data key is stored on the server only **wrapped** with a key derived from your password (PBKDF2-SHA256, 600k iterations). The default password is the empty string, so setup needs no input. **With no password, anyone with database access could unwrap the key.** Setting a password in Settings is what makes the data unreadable to the server.
- Each device keeps the data key in IndexedDB as a non-extractable `CryptoKey`, so you enter the password once per device. Changing the password only re-wraps the key: already-unlocked devices keep working and nothing is re-encrypted.
- Forgotten passwords can't be recovered. The unlock screen offers to erase the account's data and start over.
- What the server *does* see: an opaque Google account ID (only the `openid` scope is requested, so no email or name), the number and size of records, and when devices sync.

## Development

```sh
npm install
printf 'DEV_LOGIN=1\n' > .dev.vars   # enables /auth/dev-login on localhost
npm run migrate:local
npm run dev
```

With `DEV_LOGIN=1`, the sign-in screen shows a "Dev sign-in" button that skips Google. It only works on localhost.

```sh
npm run check   # typecheck client + worker
npm test        # unit tests (crypto, stats, limits)
```

## Google sign-in setup

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure the OAuth consent screen (External). No scopes beyond the defaults are needed. Publish it so anyone can sign in.
2. Create an **OAuth client ID** of type *Web application*, with authorized redirect URIs:
   - `https://counter.gabemillikan.com/auth/callback`
   - `http://localhost:5173/auth/callback` (optional, for local testing with real Google sign-in)
3. Put the client ID in `wrangler.jsonc` under `vars.GOOGLE_CLIENT_ID`, and set the secret:
   ```sh
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
   For local testing with real Google sign-in, add `GOOGLE_CLIENT_SECRET=...` to `.dev.vars`.

## Deploy

```sh
npm run deploy   # typecheck, test, build, apply D1 migrations, deploy
```

## Layout

```
src/worker/     Worker: Google OAuth, sessions, key storage, sync API
src/shared/     Types shared by the worker and client
src/client/     Preact PWA
  crypto.ts     Key wrapping and record encryption
  store.ts      IndexedDB storage, sync engine, sign-in/unlock flow
  stats.ts      Bucketing, rolling averages, limits and tapering
public/         Manifest, icons, service worker, security headers
migrations/     D1 schema
```
