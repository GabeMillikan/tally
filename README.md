# Tally

A small, mobile-first PWA for tracking usage of things you want to cut back on (cigarettes, drinks, anything) or keep up with (water, workouts), with limits, goals and warnings. Data is end-to-end encrypted: the server stores only ciphertext.

Runs entirely on the Cloudflare free tier: one Worker (API + static assets) and one D1 database.

## Pages

- `/`: the app once signed in. Signed out, it's the welcome page: what Tally does, privacy, how to install it, and sign up or sign in.
- `/about`: the welcome page, signed in or out. The app's home screen links to it from its title, and Settings from About.
- `/tech`: how Tally is built: architecture, stack, encryption, sync and delivery.

Both have real paths (the app's own screens are in the hash), and the Worker serves them with their own title and description, for link previews and search results.

## Features

- A list of trackers, which you can reorder on the home screen (drag the handles, or use the arrow keys). Each one has a log screen with a calculator-style numpad. The amount is a plain number (default 1) in whatever unit you like.
- Custom logs, for when you didn't have your phone on you: log an amount at an earlier time, or spread over a period ("3 over the last 5 hours"), with quick picks for the period's length and "since last". Times can be later than now too: an entry logged ahead of time counts once its time comes (or, spread over a period, as the period goes by), so today's total, limits, goals and charts only ever count what's happened so far. An amount spread over a period counts evenly across it everywhere: charts, today's total, and limits (it drains out of a rolling limit gradually rather than all at once). It's one entry in History, listed by when it ended.
- Groups, for keeping related trackers together (e.g. a "Gym" group with a tracker per muscle group). A group is one card on the home screen that opens to its trackers, and shows which was logged last and any that are over their limit. Make trackers inside a group, or move one in or out from its settings. Deleting a group keeps its trackers, which go back on the home screen.
- The app opens on the home screen, including when you come back to it after 5 minutes or more in the background. Come back sooner and it's where you left it.
- Optional rolling limits per tracker: at most N within the last X hours or days (e.g. "10 in any 24 hours"), counted back from right now rather than from midnight. A tracker can have several, which all apply at once (e.g. "2 in any 4 hours" and "6 in any 24 hours"). Each has a meter showing progress, the Log button warns you before you cross the limit, and you get an alert when you do. When there isn't room under a limit for the amount you're about to log, countdowns show when more room next opens up (and how much there is then), and when half and all of it free up; tracker cards show when there's room for 1 under every limit.
- Optional rolling goals per tracker, the other way round, and also as many as you like: at least N within the last X hours or days (e.g. "1 in any 7 days" for each muscle group in a Gym group), also counted back from right now. A meter shows how much is left to go, the Log screen says when an amount would meet it, and you're told when it does. While it's met, a countdown shows when it's due again (when it won't be met if nothing more is logged), and tracker cards show it too. Group cards list any trackers that are below a goal. A tracker can have both limits and goals, as long as every goal can be met without going over a limit. Trackers saved with a single limit or goal by an older version show it as the first in the list.
- Trends: hourly, daily, weekly and monthly totals, plus a time-of-day breakdown. The hourly chart shows the last 24 hours against what's usual for each hour, and today so far against what's usual by this time of day; the others have rolling averages. The limit and goal lines (the strictest of each, with several) are drawn when their window matches the chart's columns (1 hour on the hourly chart, 24 hours on the daily one, 7 days on the weekly one), and each column is drawn against the limits and goals that applied then, not today's. Changes are green when they're in the direction you want: less for a tracker with a limit, more for one with only a goal. Swipe a chart right for the period before (on 1W, the week before), and left to come back, or use the arrows beside the dates shown; the tiles then compare what's shown with as long a stretch just before it. Tap the dates to pick where the chart starts (a day, or a date and time on 1H), e.g. one day from last year on 1D, then swipe from there.
- A history of each tracker's limits and goals. Saving new ones keeps the ones they replace, with when they changed (a change within 10 minutes of the last one just corrects it). In the tracker's settings, under Earlier limits and goals, you can edit them, change when each began, remove one, or add earlier ones, such as from before this was kept. Trackers whose limits and goals were saved by an older version start with a history from the dates they were turned on.
- An optional cost per tracker: a price and how many it's for (e.g. $12 for 20, or just the price of 1). Amounts then show what they come to in dollars: today's total on the home screen and the Log screen, the amount about to be logged, each entry and day in History, and on Trends, the tiles (with what the average comes to in a year), the selected column, and a dollar axis on the right of the chart. Below it, Cost over time shows what it adds up to: a running total across the columns shown, and totals for the past 7, 30 and 365 days and all time. It applies to everything logged, including before it was set.
- History, with editing (amount, time, or period), delete and undo. Its days run until the hour a new day starts (below), so a late night is listed under the evening it began.
- A setting for when a new day starts: 4am by default, or any hour from midnight to 6am. Anything logged after midnight but before then counts toward the day before, in today's total, the daily, weekly and monthly charts, and History. It's saved to the account, so every device goes by the same hour.
- Offline-first. Entries are saved on the device and sync when online.
- No username, password or email. Creating an account suggests an **account key** (like `7KQ2-M9XD-AB0C-DEFG-HJ1K-MNPQ`) that you save in your password manager, and signing in is filling in that one field. If the password manager swaps in its own suggested password (Safari's "Use Strong Password"), that becomes the key instead; any key of 15+ characters is accepted. It can't be recovered or reset (see below).
- Export and import in Settings, for manual backups. The export is a plain, unencrypted JSON file of every tracker, group and entry. Importing merges a backup into the account: its trackers, groups and entries are added, ones that are already there are replaced with the backup's version, and nothing is deleted.

## Encryption model

- Each account has a random AES-256-GCM **data key**, generated at sign-up. Every record (tracker, group, entry, or the account's settings) is encrypted with it before upload, with the record ID bound in as authenticated data. Records aren't labeled as trackers, groups or entries, though their sizes and how they change can hint at which is which. The settings record is the exception: its ID is `settings`, so every device can find it, which tells the server that one exists but not what's in it.
- The suggested **account key** is 120 random bits (24 Crockford base32 characters), generated on the device. Any other key, like a password manager's, is first stretched with PBKDF2-SHA256 (600k iterations) in case it's weaker than it looks. The key is never sent anywhere; HKDF splits it into two independent keys:
  - an **auth key**, sent to the server at sign-in. The server stores only its SHA-256 hash and looks the account up by it, so it can recognize you without being able to derive anything else;
  - a **wrapping key**, which encrypts the data key before it's stored on the server.
- So the server holds the wrapped data key, but never anything that unwraps it. Losing the account key means losing the data.
- Each device keeps the data key in IndexedDB as a non-extractable `CryptoKey`, so you enter the account key once per device.
- What the server *does* see: the number and size of records, and when devices sync.
- This protects against a database leak or a curious operator. It can't protect against a server that's been changed to send malicious code to the browser, which is a limit of any web app that encrypts in the browser.

## Development

```sh
npm install
npm run migrate:local
npm run dev
```

Create an account on the sign-in screen; local accounts live in the local D1 database under `.wrangler/`.

```sh
npm run check   # typecheck client + worker
npm test        # unit tests (crypto, backups, stats, limits, goals)
```

## Deploy

```sh
npm run deploy   # typecheck, test, build, apply D1 migrations, deploy
```

## Layout

```
src/worker/     Worker: accounts, sessions, key storage, sync API
src/shared/     Types shared by the worker and client
src/client/     Preact PWA
  crypto.ts     Account keys, key wrapping and record encryption
  store.ts      IndexedDB storage, sync engine, sign-in flow
  backup.ts     Export and import file format
  stats.ts      Bucketing, rolling averages and rolling limits
  site.tsx      The welcome page and How it's built
public/         Manifest, icons, service worker, security headers
migrations/     D1 schema
```
