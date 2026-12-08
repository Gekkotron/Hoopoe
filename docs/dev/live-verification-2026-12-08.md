# Live verification pass — 2026-12-08

Earlier audits were done by reading code. This pass ran the three paths
that had never been exercised live: the DB-gated suite on a real Postgres,
the Docker stack on the GEEKOM, and the desktop sidecar in `AUTH_MODE=none`.

**Code under test:** `main` @ `724851b1` (#120).
**Host:** macOS arm64, Node 26 (tests), bundled Node 22 (sidecar).
**Constraints:** no Docker on the Mac and no emulator. The GEEKOM was
probed read-only over HTTP and through the update runner's job log. Nothing
was redeployed.

## 1. Backend suite on a real PostgreSQL 16

PostgreSQL 16.16 (native binaries from the `embedded-postgres` npm
package, run from a scratch directory) is the same major version as
`docker-compose.yml` and the CI `postgres:16-alpine` service. CI's sequence
was replayed against it:

```bash
export DATABASE_URL=postgres://hoopoe:hoopoe@127.0.0.1:55432/hoopoe \
       SESSION_SECRET=… RUN_DB_TESTS=1
npx tsx -e 'import("./src/db/migrate.js").then(m => m.runMigrations())'
npx vitest run
```

| | |
|---|---|
| Migrations | 0000 → 0051 applied cleanly on an empty database |
| Test files | 227 passed, 2 skipped (PGlite-only by design, e.g. `pglite-smoke`) |
| Tests | 2325 passed, 14 skipped, 14 todo |
| Duration | 179 s |

**Result: green.** CI's `backend-tests` job on the same commit (run
48151434353) is also green against `postgres:16-alpine`.

A second full run with `--trace-deprecation` timed out
`tests/update-release-script.test.ts` (2 tests, ~6 s each). It passes on
its own (4/4): it's the same load-induced timeout flake as the app-boot
tests already noted in project memory.

### Finding: concurrent queries on one transaction client (T-391)

pg logs `DeprecationWarning: Calling client.query() when the client is
already executing a query` during restore tests. Trace:

```
at async Promise.all (index 1)
at loadV5Rows (src/domain/backup/dump-v5.ts:26)
at snapshotCarryOver (src/http/routes/backup/carry-over.ts:78)
```

`loadV5Rows` fans out eight selects with `Promise.all`. On the pool that's
fine; when the restore passes its transaction (one client), pg 8 queues
them with a warning. pg 9 removes the queueing, and the restore carry-over
will throw. PGlite doesn't warn, so only a real-Postgres run surfaces it.

### Backup drill on Postgres

`backend/scripts/backup-drill.ts` was broken on both drivers: it still
called `GET /api/backup/export`, which now answers 410 (plaintext export
removed). This change updates it to the encrypted POST export + import, and
adds `DRILL_DATABASE_URL` to run it on Postgres (an empty, throwaway
database: the drill reseeds it).

| Driver | Round-trip | combinedSha256 |
|---|---|---|
| PGlite | MATCH | `799a9402…66ee37` |
| PostgreSQL 16.16 | MATCH | same |

Seeded: 2 accounts, 9 categories, 5 rules, 210 transactions, 3 budgets,
1 balance checkpoint. On Postgres: export 99 ms, restore 178 ms.

## 2. Docker stack on the GEEKOM

Read-only checks only: HTTP from the LAN and the update runner's
`list_projects` / `get_job`.

| Check | Result |
|---|---|
| Deployed commit | `b7743d63` (#99), **13 commits behind `main`**, no migration in between |
| Last `update.sh` job (2026-12-06) | succeeded: images rebuilt, backend + frontend recreated |
| `GET /` via nginx | 200, SPA served |
| Security headers | `X-Frame-Options: DENY`, `nosniff`, `frame-ancestors 'none'`, `no-referrer`, `Cache-Control: no-cache` on `index.html` |
| `GET /api/auth/me` (no session) | 401 JSON from Fastify, so the proxy → backend path works |
| `/health`, `/metrics` from the LAN | not proxied (nginx only forwards `/api/`), the SPA answers. As designed |

### Finding: `update.sh` reports success without checking health (T-392)

The job log ends with `Container hoopoe-backend-1 Started` and then
`Update complete.`. The runner's `health` field is `null`. `update.sh` runs
`docker compose up -d`, which returns once containers start, not once
they're healthy. A backend that fails its migrations at boot would still
produce a "succeeded" update. Since #110 the backend has a compose
healthcheck, so `docker compose up -d --wait` would make a failed boot fail
the job. (The GEEKOM doesn't run #110 yet: at `b7743d63` the frontend still
uses a plain `depends_on: [backend]`.)

`update.sh` also still takes no database dump before migrating (see the
deployment notes); a pre-update `pg_dump` into `backups/` would fit in the
same change.

## 3. Desktop app (Tauri sidecar, `AUTH_MODE=none`)

`node desktop/scripts/build-sidecar.mjs` built the host sidecar in 44 s
(393 MB, 52 migrations, Node 22 checksum-verified).

**Encryption-at-rest smoke** (`SIDECAR_DIR=desktop/sidecar bash
desktop/scripts/smoke-encryption.sh`, the release workflow's Layer 1): all
6 stages passed (enable, clean-shutdown flush, locked boot + unlock,
snapshot persistence, crash recovery, disable).

**`AUTH_MODE=none` contract**: the built sidecar was spawned the way
`spawn_sidecar` does (`DATA_DIR`, `HOOPOE_LAUNCH_TOKEN`) and probed with
raw HTTP:

| Check | Result |
|---|---|
| `HOOPOE_PORT=<n>` on stdout | yes |
| No launch cookie | 403 |
| Launch cookie → `/health` | 200 `{"ok":true,"driver":"pglite","version":"1.0.0-rc.11"}` |
| `Host: evil.example` | 403 (DNS-rebinding guard) |
| `Host: localhost:<port>` | 200 |
| `/api/auth/me` without login | 200 `{"user":{"id":1,"username":"local"}}` |
| SPA at `/` (`SERVE_STATIC`) | 200 `text/html` |
| Second instance on the same data dir | refused: `HOOPOE_FATAL=another sidecar (pid …) already has this data directory open` |
| SIGTERM | clean exit 0 |
| Restart | account created before restart is still there |
| Write with `Origin: http://evil.example` + launch cookie | **201 accepted** (see below) |

**Rust shell:** `cargo test --locked` in `desktop/src-tauri` on macOS:
7 passed, 0 failed.

### Finding: no Origin check on state-changing requests (T-395)

Nothing on the server compares `Origin` (or `Sec-Fetch-Site`) on writes.
A cross-site page can't carry the launch cookie (`SameSite=Strict`) or the
session cookie on a POST (`SameSite=Lax`). But SameSite ignores ports, so
a page served from any other port on the same host is *same-site*: another
local dev server for the desktop app, or any other service on the GEEKOM's
IP in Docker mode. JSON bodies still need a CORS preflight, which fails,
but `multipart/form-data` is a CORS-simple type and `@fastify/multipart` is
registered (imports, attachments). This is defense in depth, not a live
exploit.

### Finding: the desktop updater doesn't exist, but the docs describe one (T-393)

There is no `tauri-plugin-updater`, no `updater` block or signing key in
`tauri.conf.json`, and no update manifest in `release.yml`. The July blog
post says "No auto-updates yet". But `docs/users/troubleshooting.md` (and
its FR copy on the website) has "App won't start after an update — the app
updated silently overnight" and "Auto-update sits at Downloading…
forever".

### Finding: desktop recovery docs name the wrong file and folder (T-394)

Since the rename, the sidecar moves `athena.db*` to `hoopoe.db*` on every
boot (`backend/src/entry/tauri.ts`), and the data dir is
`~/Library/Application Support/com.gekkotron.hoopoe.desktop` (the bundle
identifier). `troubleshooting.md`, `backup-recovery.md`,
`encryption-at-rest.md`, `security-and-privacy.md` and `desktop/README.md`
still say `athena.db`, and the troubleshooting `mv` command uses
`~/Library/Application Support/Hoopoe/`. A user following the corruption
recovery steps would find no file to rename.

## Not covered

- **The packaged app** (`.dmg` + WebView, Layer 2 `smoke-installed.sh`): it
  needs a full `tauri build`; the release workflow runs it on every tag.
- **Docker images built from `main`**: built on every PR by CI's
  `docker-build` job; not started on the Mac (no Docker). The GEEKOM will
  run them on the next `update.sh`.
