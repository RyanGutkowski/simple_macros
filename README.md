# Macros

Macro and weight tracking: an offline-first PWA, with a sync server on laptop-server. It replaces the
Android app in `AndroidStudioProjects\SimpleMacroTracking`, whose data comes over through that app's
**Export All Data (JSON)** file. The plan is in [docs/plan.md](docs/plan.md).

## Layout

- `src/core/`: shared by the server and the PWA. The data model (`types.ts`), macro math and the
  recurring-entry rules (`macros.ts`), and record validation (`validate.ts`).
- `src/server/`: the server. `store.ts` (SQLite, sync), `app.ts` (HTTP API), `import.ts` (the Android
  export), `main.ts` (command line).
- `test/`: `npm test`.

TypeScript runs directly on Node 24 (type stripping), so there is no build step for the server.
Write only erasable TypeScript: no `enum`, no `namespace`, no constructor parameter properties.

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
npm run server                                 # serve on :8770 with ./data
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
