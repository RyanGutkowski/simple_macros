# Deployment: main is what runs

What runs on laptop-server is always the newest commit on `main` on GitHub. Push to `main` and the
server deploys it within a minute. The setup is copied from Chess Coach's.

## On the server

`/srv/services/macros`:

| Path | What it is |
| --- | --- |
| `repo/` | Fetch-only clone the deploys build from. |
| `src/` | The deployed commit's files. Replaced on every deploy; never edit it. |
| `.env` | What's deployed: commit, subject, time, `ui` hash. |
| `state/` | `deployed`, `failed`, `hold`, `build.log`, and the lock. |
| `data/` | `macros.db`. Untouched by deploys. |

`macros-deploy.timer` runs `macros-deploy auto` every minute (`deploy/auto-deploy.sh` and
`deploy/systemd/`; a deploy installs newer copies of both). When `origin/main` moved, it builds the
commit into a new image while the old container keeps serving (the build type-checks and runs the
tests, so a commit that fails either never goes live), swaps containers, and waits for the health
check. If the new one isn't healthy, the previous image comes back. A failure is kept in
`state/failed` and server-watch alerts on it (`macros_deploy`).

- `macros-deploy now`: deploy `main` right away.
- `macros-deploy status`: what's deployed, what's on `main`, failures and holds.
- `macros-deploy rollback`: back to the image before the last deploy, until the next commit.
- `macros-deploy hold [why]` / `release`: pause or resume automatic deploys.

`GET /api/version` (no sign-in) says what's deployed.

## Address

https://laptop-server.tail3adf5e.ts.net:9443, from `tailscale serve` (9443 -> 127.0.0.1:8775). The
container's port is published on localhost only, so Tailscale is the only way in.

## Commands in the container

```
docker exec macros macros pairing-code        # pair a new device (15 minutes, once)
docker exec macros macros clients             # paired devices, with ids
docker exec macros macros remove-client ID    # unpair one (also from Settings > Devices)
docker exec macros macros import /data/x.json # import an Android export (safe to repeat)
docker exec macros macros backup /data/y.db   # consistent copy (the snapshot uses this)
```

## Claude (AI entries)

`POST /api/ai/estimate` runs `claude -p` (Claude Code, installed in the image) with the model the
app asks for (`haiku`, `sonnet`, `opus`), no tools, and a JSON schema for the answer. The request
goes in as a stream-json message, so a meal photo (shrunk to 1568 px JPEG on the phone) can go
with it as an image block; the answer is the last line of the stream-json output. It signs in
with the Claude subscription's long-lived token: `CLAUDE_CODE_OAUTH_TOKEN` in `/etc/claude-token.env`
on the server (root:alex 640), which `docker-compose.yml` loads if it exists. The token comes from
`claude setup-token` and lasts about a year; `/srv/README.md` ("Claude token") says how to renew it.
