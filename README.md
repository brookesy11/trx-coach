# TRX Coach

A personal 4-day TRX workout timer. The phone app stays a static site at [https://brookesy11.github.io/trx-coach/](https://brookesy11.github.io/trx-coach/). Completed workouts are also stored in Postgres so they outlive ntfy’s short retention.

ntfy pings are unchanged. The database write is a second copy. If that write fails or the phone is offline, the workout stays in `localStorage` and is retried later.

## Why this setup

The site is one person’s public static PWA, with no accounts. A small Vercel Function plus [Neon Postgres](https://vercel.com/marketplace/neon) (the Marketplace database that replaced Vercel Postgres) is enough: the function checks a device key, and Neon’s free tier holds the rows. The key lives in the phone’s `localStorage` and in Vercel’s environment, never in this repo. GitHub Pages keeps serving the current URL. The phone calls the Vercel URL with CORS limited to that Pages origin, localhost, and this project’s `*.vercel.app` hosts.

## What gets stored

Each counted finish (at least 10 minutes, same rule as the ntfy `done` ping) is one row:

| Field | Meaning |
| --- | --- |
| `date` | Workout day, `YYYY-MM-DD`. This is the app’s day key. Keep the phone timezone on **America/Denver** so it matches the calendar the app already uses. The API does not shift it to UTC. |
| `dayType` | `Push`, `Pull`, `Legs`, or `Full body` |
| `exercises` | The five moves actually used, including swaps. `swapped: true` when that slot differs from the unedited plan. `setsDone` is how many of the three work sets were completed. |
| `durationSec` | Seconds from start to finish. A longer finish for the same day replaces the moves. A shorter one does not. |
| `rating` | `easy`, `solid`, or `brutal` (the Easy / Solid / Brutal buttons). `right` is accepted as `solid`, and `hard` as `brutal`. |
| adds | Custom-move requests, the same `{ name, slot, cat }` payload as the ntfy `add` ping, kept even when they are not attached to a finish. |

Workouts finished on this phone before the log existed are uploaded once from the on-device log (day, type, duration, rating). Those rows have an empty `exercises` list because the old log did not keep the moves.

A session started with a test ping prefix (`trx:pingPrefix`) is not written to the database, same as the bot ignoring those pings.

## One-time setup

Nothing here is deployed yet. The Vercel account `brookesy11` (`brookesyisme@gmail.com`, Hobby team) can create the project, but this repo does not have a Vercel CLI login, so the database and device key still have to be created by that account.

Run these from a checkout of `main` after this change is merged. Do not paste the key or the database URL into the repo, a pull request, or a chat.

```bash
npx vercel@latest login
npx vercel@latest project create trx-coach
npx vercel@latest link --yes --scope brookesy11 --project trx-coach
npx vercel@latest git connect https://github.com/brookesy11/trx-coach
npx vercel@latest integration add neon --name trx-coach --billing-plan free_v3
```

`free_v3` is Neon’s free plan (no credit card). The integration connects production, preview, and development and sets `DATABASE_URL`. If `integration add neon --help` lists a region, `aws-us-west-2` is a reasonable choice for Denver; otherwise leave the default.

Create one device key and store it only in Vercel. The same value is what you paste into the phone.

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
npx vercel@latest env add DEVICE_KEY --environment production,preview,development --sensitive --yes
```

The second command reads the key from the prompt or from stdin. Do not pass it with `--value` if that would land in shell history. Check names only:

```bash
npx vercel@latest env ls
```

You should see `DATABASE_URL` (from Neon) and `DEVICE_KEY`. `POSTGRES_URL` is also accepted if that is the name Neon used instead.

Deploy, then open the deployment URL (not the GitHub Pages URL):

```bash
npx vercel@latest --prod
```

The first request creates the tables. The same statements are in `db/001_init.sql` if you want to run them by hand against `DATABASE_URL`.

### On the phone

Update the site (the service worker cache is `trx-coach-v22`), finish a workout, tap **Finished**, then **History**.

1. Log address: the production origin, such as `https://trx-coach.vercel.app` (no path).
2. Device key: the same `DEVICE_KEY` value.
3. **Save on this phone.**

Both stay in `localStorage` on that phone. Forget key removes only the key. Until this is saved, finishes still ping ntfy and wait in the local queue.

## Read API

Every route requires the device key. Send it as `Authorization: Bearer <key>` or `X-Device-Key: <key>`. A key in the query string is ignored. If `DEVICE_KEY` is unset, the API returns 503. A wrong key returns 401.

```bash
curl -sS \
  -H "Authorization: Bearer $DEVICE_KEY" \
  "https://trx-coach.vercel.app/api/workouts?from=2026-11-01&to=2026-12-31"
```

`from` and `to` are inclusive `YYYY-MM-DD` America/Denver days. Omit them to read the stored range (up to 1000 workouts).

```json
{
  "timeZone": "America/Denver",
  "workouts": [
    {
      "id": "w:2099-06-15",
      "date": "2099-06-15",
      "timeZone": "America/Denver",
      "dayType": "Test",
      "exercises": [{ "slot": 1, "name": "Fake move", "swapped": false, "setsDone": 3, "sets": 3 }],
      "durationSec": 900,
      "rating": "easy",
      "createdAt": "2099-06-15T18:00:00.000Z",
      "updatedAt": "2099-06-15T18:00:00.000Z"
    }
  ],
  "adds": [
    { "id": "a-example", "date": "2099-06-15", "name": "Fake custom move", "slot": 2, "cat": "push:primary", "createdAt": "2099-06-15T18:00:00.000Z" }
  ]
}
```

`node scripts/read-workouts.mjs 2026-11-01 2026-12-31` prints that JSON. Set `TRX_API_BASE` and `DEVICE_KEY` in the environment first.

`POST /api/workouts` with the same header upserts one workout. `POST` with `"kind": "add"` stores one custom-move request. The phone does both. A stats script only needs `GET`.

## Environment variables

| Name | Where it comes from | Required |
| --- | --- | --- |
| `DATABASE_URL` | Neon integration. Pooled connection string. | Yes. `POSTGRES_URL` is the fallback name. |
| `DEVICE_KEY` | You generate it and add it in Vercel. | Yes. The API stays closed until this is set. |

No other secrets. `.env.example` lists the names with empty values. `.env`, `.env.local`, and `.vercel/` are gitignored.

## Local check

`npm test` covers the merge rules, the device-key check, and the offline queue. It does not talk to Neon.

`npm run dev:api` serves a memory-only copy of the API on `http://127.0.0.1:8787` with the fake key `local-test-device-key`. That process is for trying the History screen. It is not the hosted log, and it forgets everything when it exits.
