# Macros

Macro and weight tracking: an offline-first PWA, with a sync server. It replaces the
Android app in `AndroidStudioProjects\SimpleMacroTracking`, whose data comes over through that app's
**Export All Data (JSON)** file. The original plan is in [docs/plan.md](docs/plan.md).

## Running on this computer

The server runs in Docker from [compose.local.yml](compose.local.yml), restarts on its own after a
reboot, and listens on 127.0.0.1:8775 only. Phones reach it over Tailscale at
https://ltserver.tailfc66c4.ts.net:9443 (`tailscale serve --bg --https=9443 http://127.0.0.1:8775`).

- Database: `data/macros.db` (never commit it).
- AI entries: `claude-token.env` holds `CLAUDE_CODE_OAUTH_TOKEN=...` from
  `docker exec -it macros claude setup-token` (a Claude Pro token, lasts about a year). After
  changing it: `docker compose -f compose.local.yml up -d --force-recreate`.
- Update after pulling changes: `git pull && docker compose -f compose.local.yml up -d --build`
  (the build type-checks and runs the tests; if it fails, the running container is left alone).
- Pair a device: `docker exec macros macros pairing-code` (15 minutes, works once).
- Backups: `~/.local/bin/macros-backup` runs daily at 3 AM (cron) and keeps 14 copies in
  `~/backups/macros/`. To restore: `docker compose -f compose.local.yml down`, copy a backup over
  `data/macros.db`, then `docker compose -f compose.local.yml up -d`.

## Layout

- `src/core/`: shared by the server and the PWA. The data model (`types.ts`), macro math and the
  recurring-entry rules (`macros.ts`), what each action changes (`ops.ts`: adding food, recipes,
  recurring skips and edits, deleting a food), and record validation (`validate.ts`).
- `src/server/`: the server. `store.ts` (SQLite, sync, pairing), `app.ts` (HTTP API), `barcode.ts`
  (Open Food Facts), `import.ts` (the Android export), `main.ts` (command line).
- `src/web/`: the PWA (React). `store.ts` is the device's own copy of the data in IndexedDB plus the
  outbox of changes not yet sent; `sync.ts` sends and fetches in the background; `ui/` are the
  screens. `public/sw.js` keeps the app itself available offline.
- `test/`: `npm test`.

## Offline

The app reads and writes only its local copy, so everything works without a connection except
looking up a barcode that isn't in your foods yet and AI entries. Changes wait in the outbox
and go out when the server is reachable; the badge at the top shows what's waiting. Each device
pairs once with a one-time code (`pairing-code` on the server).

TypeScript runs directly on Node 24 (type stripping), so there is no build step for the server.
Write only erasable TypeScript: no `enum`, no `namespace`, no constructor parameter properties.

## Food versions

Diary entries store a food and an amount, and days are totalled from the food's current numbers. So
changing the numbers of a food that's already in the diary makes a new version (`saveFood` in
`ops.ts`). Past days keep the old version, which is marked `replacedBy` and hidden from lists, search,
barcode matches and AI. Recurring entries switch to the new version from today, and recipes switch
to it and recalculate. A food that was never eaten, or a change to the name only, is edited in place.
AI entries send Claude your foods' names and units but not their numbers. A matched food then shows
your saved numbers next to Claude's own estimate, with a button to use Claude's.

## How sync works

- Every record is `{ table, id, updatedAt, deleted, data }`. New ids are random UUIDs, made on the
  device. A delete is a record with `deleted: true` and no data.
- `POST /api/sync` with `{ since, changes }` pushes a device's queued changes and returns
  everything stored after `since`, plus a new `cursor`. If `more` is true, call it again.
- Conflicts are last-write-wins on `updatedAt`. A push that loses gets the newer version back.
- A recurring entry's override for a day has the id `recurringId@date`, so there's only ever one.
- Clients sign in with a token: `Authorization: Bearer <token>`.

## Commands

```
npm run build                                  # type-check and build the PWA into dist/
npm run server                                 # serve the API and dist/ on :8770 with ./data
npm run dev                                    # PWA with live reload on :5173, /api -> :8770
npm run cli -- pairing-code                    # one-time code to pair a device (15 minutes)
npm run cli -- add-client "pixel"              # token for a new device (shown once)
npm run cli -- clients
npm run cli -- import macro-backup.json        # import the Android export (safe to repeat)
npm run cli -- import macro-backup.json --dry-run
npm run cli -- backup copy.db                  # consistent copy while running
npm test
npm run typecheck
```

`import` checks itself. It compares every day's calories and macros (diary plus recurring entries)
computed from the old tables with the same days computed from what it stored, and exits non-zero
on any difference.

Never commit an export file or `data/`: they hold personal data (`.gitignore` covers both).
