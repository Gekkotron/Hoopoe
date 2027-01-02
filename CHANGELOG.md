# Changelog

All notable versions of Hoopoe are listed here.

Format inspired by [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
the project follows [SemVer](https://semver.org/) — `MAJOR.MINOR.PATCH`.

Each section carries the version and the date in `YYYY-MM-DD` format.
The `.github/workflows/release.yml` workflow extracts the section matching
the `vX.Y.Z` tag and publishes it as the GitHub release body — keep this
exact format (`## [X.Y.Z] - YYYY-MM-DD`).

## [Unreleased]

### Added
- **Keyboard and screen reader access to dialogs, rows and charts.** Every
  dialog now keeps Tab inside it, closes on Escape, gives focus back to the
  button that opened it, and announces its title; with two dialogs open,
  only the top one reacts. Freshly issued 2FA recovery codes can no longer
  be dismissed by accident: only **Finish** closes them. On each transaction
  row, the category and notes fields are named after their transaction. The
  balance and investments charts can be read point by point: focus the
  chart, then use the arrows, Page Up / Page Down, Home and End.
- **Loans: link the monthly debits.** On a loan, **Associate transactions**
  takes an account and a label word, suggests the debit of each instalment
  (±10 days, amount within 5 %, insurance included or not) and links the
  ones you keep. The schedule gains a Transaction column (linked debit,
  or **Link…** to pick one by hand), and the drawer counts the past
  instalments matched. The rule is saved, so later imports into that
  account link new debits automatically. Display only: the computed
  schedule is unchanged. Backups carry the rule and the links. Migration
  `0054_loan_transactions.sql`.
- **Several bank sync times a day.** *Données → Synchronisation bancaire*
  now takes one to four retrieval times instead of one: add a time with
  **+ Ajouter une heure**, remove one with its **×**. "Prochaine
  récupération" shows the nearest one. An app that was off across several
  times catches up once at launch. Four is the PSD2 limit on syncs made
  while you are not there. An existing single hour carries over unchanged.
  Adding a time that already passed today waits for the next one shown,
  even when another setting is saved or the app restarts before the
  next check. Migration `0055_bank_sync_hours_changes.sql`.
- **Category emoji and a searchable category picker.** A category can
  carry one emoji (Rules → Categories), shown before its name everywhere;
  text symbols such as ©, ™ or ↔ are refused. The emoji picker offers the
  full emoji list, browsable by group and searchable by name or keyword in
  English or French (`water`, `eau`, `elec`, `bar`). Picking a category on a
  transaction now opens a list with a search box that matches word starts,
  accents ignored (`ma` finds "Maison", not "Animaux"), with subcategories
  indented under their parent; Tab closes it and moves on to the next
  field. Backups carry the emoji.
- **MCP: split a transaction.** New `get_splits`, `set_splits` and
  `clear_splits` tools let an assistant read, set and remove a transaction's
  split across categories. `set_splits` and `clear_splits` need **Allow
  changes**; the server rules (2+ splits, exact sum, same sign, no transfers)
  are unchanged.
- **Verifiable releases.** Every GitHub release now attaches a `SHA256SUMS`
  file for its installers, and every installer and GHCR image carries a
  signed build provenance attestation (`gh attestation verify`). The
  release notes and the desktop install guide explain how to check both.
- **Themes.** Settings → General → Appearance offers two light themes
  next to Nocturne (still the default): **Ivoire calme**, warm ivory
  with sage and an amber glow, and **Soft**, lavender with a violet
  accent and Plus Jakarta Sans. The choice is saved per device and
  applies before first paint. Text on both light themes meets WCAG AA,
  and a unit test enforces it.
- **Backup format v5: a restore no longer loses envelopes, recurring series,
  PDF layouts, FX rates or settings.** The portable dump now also carries
  envelope assignments, targets and month holds, recurring series with
  their transaction links, learned PDF statement layouts, FX rates and the
  settings (notification preferences included), all by natural keys. It is
  backward compatible: v1 to v4 files still restore, and a restore never
  clears an area the file does not carry. Settings, FX rates and month
  holds are left as they are; envelopes, recurring series, PDF layouts and
  PDF imports in progress hang off the replaced accounts and categories, so
  they are kept and re-attached by account and category name. The Discord
  webhook URL, the CallMeBot API key and the other secrets (2FA, MCP, bank
  sync, backup destinations) are never exported, and a restore keeps the
  ones already on the target.

### Changed
- **Docker: health-gated startup and reproducible images.** Both images
  now declare a `HEALTHCHECK` (the backend's checks `/health`, which also
  reaches Postgres), and the compose files start the frontend only once
  the backend is healthy, so nginx no longer comes up in front of a
  backend that is still migrating. The images install with `npm ci` from
  the lockfiles and pin their Node and nginx base images by digest
  (Dependabot bumps them weekly). `/health` probes no longer fill the
  backend logs.
- **Faster transaction pages on long-lived accounts.** The running balance
  shown on an account's transaction list is now computed by Postgres for
  the rows on screen, instead of the backend loading the account's whole
  history on every page. The balances themselves are unchanged.
- **One version number everywhere.** The backend, frontend and MCP
  packages now carry the release version (they said `1.0.0-desktop-rc1`
  and `0.1.0`), so the desktop app and the MCP server report the version
  you installed. A test fails CI when they drift from
  `tauri.conf.json`.
- **Tailwind CSS 4.** The web app's styles now build with Tailwind 4 (and
  TypeScript 6). The interface looks the same in all three themes, but
  the minimum browser versions rise to Safari / iOS 16.4, Chrome 111 and
  Firefox 128 (all from early 2023).
- **Smoother transaction search.** The search box now waits until you
  pause typing before it filters, so a word sends one request instead of
  one per letter. While the next result loads, the list keeps showing the
  current rows instead of going blank, and typing no longer redraws every
  row on screen.

### Fixed
- **Failed loads no longer look like empty results.** When a request
  fails, these screens now show an error with a Retry button instead of
  an empty state: Transactions (accounts list down, which used to leave
  the table blank), Sort, a goal's activity, Monthly averages and an
  account's balance checkpoints. The OCR progress screen stops spinning
  on a failed status poll. A server error on sign-in check shows
  "Couldn't reach the server" instead of sending you to the login page;
  only an expired session still does.
- **`update.sh` no longer reports a failed boot as a successful update.**
  It now brings the stack up with `docker compose up -d --wait` and exits
  non-zero when the backend or frontend isn't healthy within
  `HOOPOE_WAIT_TIMEOUT` seconds (default 300). Before the new containers
  start migrating, it writes a timestamped `pg_dump` into `./backups/`
  (owner-only), like `update-release.sh` does; `HOOPOE_NO_BACKUP=1` or
  `--no-backup` skips it.
- **Docs that said the wrong thing.** SECURITY.md lists every outbound
  call, not only OCR: bank sync (Enable Banking), CallMeBot and Discord
  notifications, and remote (WebDAV/FTP) backups, all opt-in. The desktop
  install guide describes the Linux `.deb` the release ships (not an
  `.AppImage`) and the Apple Silicon-only macOS `.dmg`. README and
  CONTRIBUTING say Node 22, and README no longer links to files that
  aren't in the repository.
- **"Today" is your local day everywhere, not the UTC one.** Just after
  local midnight (until 01:00 or 02:00 in Europe/Paris) several screens
  still used yesterday's date: the budget report's default month and its
  elapsed days, goal overdue counts, upcoming recurring payments ("Demain"
  instead of "Aujourd'hui"), the Dashboard's complete-month windows and
  insights, the envelope-exceeded notification's month, and the bank-sync
  check that treats an expired consent as lapsed. They all key off the
  local calendar day now.
- **Impossible dates are refused with a 400.** Transactions, balance
  checkpoints, loans, goals, FX rates, accounts, envelope targets,
  reconciliation, import edits and backup restores accepted any
  `YYYY-MM-DD`, so `2026-13-45` or `2026-02-30` reached Postgres and came
  back as a 500. Every date field now goes through one shared check and
  answers 400 "must be a real calendar date".
- **A savings goal's history is listed by date.** Contributions were shown
  in the order they were typed in, so a backdated one sat at the top. The
  history now runs newest date first, and paging follows the same order.
- **"Goal reached" fires once when two contributions land together.** Two
  contributions saved at the same moment could both announce that the goal
  was reached, or neither could. Contributions to one goal are now recorded
  one after the other, so exactly one of them reports it.
- **Monthly, quarterly and yearly recurring series fall due on the right
  day.** Due dates stepped a fixed 30, 90 or 365 days, so they drifted: a
  series last seen on January 31 came due on March 2. They now step by
  calendar months, clamped to the month's end (January 31, then February 28,
  then March 31). The Upcoming tab's "late" count uses the same dates.
- **A dismissed recurring series stays dismissed when the bank respells the
  merchant.** A series is keyed by its most frequent label, so a new
  spelling brought it back as a fresh suggestion (and a confirmed one came
  back twice). The new pattern now keeps the old series when they share
  transactions.
- **Budget suggestions average over the whole window.** The "unbudgeted
  categories" suggestion averaged only the months with spending, so a
  category hit once for 90 over three months showed 90 instead of 30. It
  now divides by every month (or year) of the window, leaving out those
  before your first transaction.
- **The budget report refuses years before 1000.** `year=0050` (or
  `month=0050-06`) used to report 1950; it now answers 400.
- **Recurring detection stays fast when one word is in every label.** With
  a shared prefix such as "PAYPAL" on every transaction it compared each
  one with every series: about 20 seconds for 20,000 transactions, now
  under a tenth of a second. The series it finds are unchanged.
- **The transaction form asks before discarding what you typed.** A click
  outside the form or Escape closed it and lost the input. With unsaved
  changes it now asks first; Cancel still closes straight away.
- **Notifications no longer pop up twice after a reconnect.** The server
  replays the last minute of unread notifications whenever the live
  connection reopens, so the same toast or system notification could fire
  again. Each notification now shows once.
- **The app loads when browser storage is blocked.** With storage disabled
  (some private-browsing modes, locked-down browsers) the app failed to
  start. The idle lock now works in memory instead; it just doesn't
  survive a reload in that case.
- **Merging accounts keeps bank sync and duplicate detection working.**
  A merge left the source's bank-sync link behind: once the source was
  deleted the bank account showed as unmapped and stopped syncing. The
  link now moves to the merged account. Moved transactions also kept
  duplicate-detection keys tied to the deleted account, so re-importing a
  statement already imported on the source, or adding one of its
  transactions by hand, created duplicates. Their keys are now recomputed
  for the merged account. A transaction whose date, amount or label was
  edited after import is keyed from its current values.
- **Deleting transactions now deletes their receipts from disk.** Deleting a
  transaction (one at a time or in bulk), undoing an import or restoring a
  JSON backup removed the attachment rows but left the files under
  `DATA_DIR/attachments` forever. The files are now removed once the delete
  has committed. An account merge that drops a duplicate transaction moves
  its receipts onto the copy that stays instead of losing them.
- **The attachments archive no longer needs the whole library in memory.**
  The export reads one receipt at a time and gzips and encrypts it straight
  into a temporary file, which is then streamed to the browser or uploaded
  by the scheduled backup. A receipt whose file is missing on disk is left
  out instead of failing the whole export. On import, an archive that would
  inflate past 512 MB is refused with HTTP 413.
- **Statement reconciliation accepts PDFs up to 10 MB again.** The MCP
  `reconcile_statement` tool refused any PDF over about 580 KB with
  "Payload Too Large": the PDF travels base64-encoded inside JSON (and, from
  the MCP bridge, inside an encrypted envelope), and both
  `POST /api/reconcile` and `POST /api/mcp/rpc` still had the server's 1 MiB
  default body limit. Both routes now size their limit from the 10 MB PDF
  cap, so a larger PDF gets the "PDF exceeds 10MB limit" error.
- **A release tag can no longer ship a red tree.** The release workflow now
  runs the full CI suites (backend with Postgres, frontend, both e2e) on the
  tagged commit, and no Docker image or GitHub release is published unless
  they pass.
- **A stuck bank or a failing user no longer stops the scheduled bank sync.**
  Every Enable Banking request now gives up after 30 seconds (reported as an
  upstream 504) instead of waiting forever and blocking all later scheduled
  syncs. Each user now syncs on their own: an error is logged and the next
  user still syncs. Discord and CallMeBot notifications give up after 10
  seconds.
- **No more blank page after an upgrade or a crash.** A top-level error
  boundary now shows a "Something went wrong" screen with a Reload button
  instead of an empty page. A tab left open across an upgrade that asks
  for a code chunk the new build no longer has reloads itself once to
  pick up the new version (guarded so a missing chunk can't loop).
- **Cache headers for the web app.** `index.html` is served `no-cache`
  (revalidated on every load), the hashed bundles under `/assets/` are
  `immutable` for a year, and a missing bundle is a 404 instead of the
  SPA page. Applies to the Docker nginx image and to the desktop app's
  built-in server.
- **PDF imports are bounded.** A PDF over 100 pages, or with a page that
  would render past 4096 × 4096 px (or 16384 px on a side) at 150 DPI, is
  refused with a 413 (`pdf_too_many_pages` / `pdf_page_too_large`) before
  any canvas is allocated. A tiny file with a huge MediaBox could
  previously ask for a multi-GB canvas.
- **OCR jobs queue.** Scanned PDFs and photos now share a process-wide
  OCR limit (`OCR_CONCURRENCY`, default 1) instead of starting one
  Tesseract worker per upload, and a failing OCR job can no longer end
  in an unhandled promise rejection.
- **The watch folder only routes into one user's accounts.** Subfolders
  used to match account names across every user, so a statement could land
  in someone else's account with the same name. They now match only the
  accounts of the single user, or of `WATCH_IMPORTS_USER` when there are
  several. **Upgrading:** a multi-user install that uses the watch folder
  imports nothing until `WATCH_IMPORTS_USER` is set (a log warning says so).
- **Watch-folder retries.** A failure that isn't the file's fault (database
  restarting, share briefly unreachable) leaves the file in place for the
  next poll instead of renaming it `.failed`.
- **Impossible dates fail cleanly.** A date like `31/02/2026` (or
  `2026-02-31` in any format) now fails the preview and the import with a
  message naming the row, instead of a database error at insert.
- **Row cap.** One file holds at most 50,000 rows; past that the preview
  and import refuse it with a message instead of breaking the preview.
- **Photo imports are downscaled** to 3000 px on the long edge before the
  page image is stored in the draft, so a phone photo no longer becomes a
  tens-of-MB draft row.
- **CAMT reversals and BAI2 funds types.** A CAMT statement whose balances
  only reconcile with its reversal entries (`RvslInd`) flipped, as with the
  German "Storno" convention, now imports them with the right sign. BAI2
  `16` records with funds type `S`, `V` or `D` no longer shift the bank
  reference and label by the availability fields.

### Security
- **Server errors no longer leak database details.** An unexpected error
  (a failed SQL query, for example) used to reach the client with its raw
  message, which can carry the SQL text, its parameters and table or
  constraint names. The API now answers a plain `internal server error`
  500 and writes the details to the backend log only.
- **Pinned build supply chain.** Every GitHub Action in CI and the release
  workflow is pinned to a commit SHA (Dependabot keeps them current), the
  desktop build uses an exact Rust toolchain and Tauri CLI, and the Node
  runtime bundled into the desktop app (now 22.23.5) is checked against
  nodejs.org's `SHASUMS256.txt`, whose own hash is pinned in the repo.
- **Dependency advisories cleared.** The backend's Excel reader no longer
  pulls in vulnerable `unzipper`, `uuid` or `glob` releases, and the
  documentation site's Docusaurus toolchain is free of its `tinypool`,
  `serialize-javascript` and `websocket-driver` advisories. Neither was
  reachable from Hoopoe itself, and `npm audit` no longer reports them.

## [1.0.0-rc.11] - 2026-11-20

Security and correctness release: the fixes from the 2026-11-19 audit,
MCP read-only tokens, and the dependency majors (React 19, zod 4,
react-router 7, pdfjs 6, Node 26 images).

### Upgrading
- **Back up before upgrading.** `update-release.sh` does it for you;
  with `update.sh`, run `docker compose exec -T db sh -c 'pg_dump -U
  "$POSTGRES_USER" -d "$POSTGRES_DB"' > backup.sql` first. Migration 0050
  rewrites the import dedup keys, so going back to rc.10 means restoring
  that backup into an empty database.
- **`SESSION_SECRET` must not be the `.env.example` placeholder.** The
  backend refuses to boot in production with any value containing
  `replace-me`. If yours is the placeholder, move it to
  `SESSION_SECRET_PREVIOUS=`, set `SESSION_SECRET=$(openssl rand -hex 32)`
  and start once: 2FA, bank-sync, backup, MCP and notification secrets are
  re-encrypted under the new key. Remove `SESSION_SECRET_PREVIOUS`
  afterwards. Installs with their own random secret have nothing to do.
- **The backend port is published on `127.0.0.1` only.** LAN clients,
  the MCP server included, reach the API through the frontend's nginx at
  `/api/*` (port 8000 by default). Point a remote MCP bridge at the
  frontend port.
- **`/metrics` returns 404** unless `METRICS_TOKEN` or
  `METRICS_PUBLIC=true` is set.
- **`TRUST_PROXY` no longer accepts a hop count**, and `AUTH_MODE=none`
  is refused on the LAN/Docker entry (details below).
- **Folder backup destinations must sit under `BACKUP_FOLDER_ROOT`**
  (details below).
- New optional switch: `ALLOW_REGISTRATION=false` closes sign-up once the
  first account exists.

### Added
- **MCP read-only scope.** MCP tokens can now be limited to read access.
  New users default to read-only: `create_transaction`,
  `update_transaction` and `delete_transaction` are refused (403, enforced
  by the backend) until **Allow changes** is ticked in Settings → MCP.
  Existing MCP users keep write access (migration 0051 backfills them).
  The switch never rotates or revokes the token.

- **`ALLOW_REGISTRATION` switch.** Default `true`, so existing installs
  behave as before. With `false`, once a user exists, new accounts are
  refused (403 `registration_closed`) and the login page hides the
  "Créer un compte" link. The first account (onboarding) is always allowed.

- **Big-transaction alerts tell debits from credits.** Titles read "Big
  debit" / "Big credit", debits and credits are batched separately per
  account, and totals carry an explicit +/−.

- **Support menu in the footer** linking to GitHub Sponsors, Patreon and
  Buy Me a Coffee (EN + FR).

### Changed
- **Folder backup destinations are confined to `BACKUP_FOLDER_ROOT`.** The
  folder must resolve (symlinks followed) inside this directory, checked on
  save and before every run. Default: `<DATA_DIR>/backups` (`/data/backups`
  in Docker); in the desktop app, your home directory or an external disk /
  mounted share (`/Volumes` on macOS, `/media`, `/run/media`, `/mnt` on
  Linux, any non-system drive on Windows). Existing folder
  destinations outside the root stop working (the run reports
  "destination not allowed"): move them under the root, or set
  `BACKUP_FOLDER_ROOT` in `.env` to a directory that contains them.

- **`TRUST_PROXY` no longer accepts a hop count** (`1`, `2`, …). Fastify
  5.12 treats a hop count as "trust nothing", which would silently put
  every client back in one rate-limit bucket, so the backend now refuses to
  boot with one. List the proxy addresses, CIDRs or presets instead (the
  Docker Compose default `loopback,uniquelocal` is unaffected).

- **Duplicate manual entries ask first.** Adding a transaction identical to
  an existing one (same account, date, amount, label) now asks for
  confirmation ("Ajouter quand même") before adding it.

### Security
- **Accounts and categories are enforced per user.** Imports, import
  preview, photo import, filename patterns, PDF template lookup and
  transaction create / edit / bulk-categorize trusted the caller's
  `accountId` / `categoryId`, so on a multi-user install one user could
  write into another user's account or attach their categories. A foreign
  id now answers exactly like a missing one.

- **Per-client rate limits behind nginx.** The backend now trusts the
  bundled nginx hop (`TRUST_PROXY=loopback,uniquelocal` in Compose), so
  login, 2FA and registration throttling apply per device instead of one
  shared bucket. nginx overwrites `X-Forwarded-For` instead of appending,
  and the backend port is published on `127.0.0.1` only so it cannot be
  reached around nginx.

- **The `.env.example` `SESSION_SECRET` placeholder is refused in
  production**, with a one-boot rotation path through
  `SESSION_SECRET_PREVIOUS` (see Upgrading). `.env.example` now ships the
  value empty, Compose fails fast when it is unset, and
  `update-release.sh` stops before touching anything when `.env` still has
  the placeholder.

- **Changing your password or disabling 2FA signs out your other
  sessions.** The current session stays. After 5 consecutive wrong 2FA
  codes the account's 2FA step is locked for 15 minutes, whatever the
  client address; recovery codes are not spent during the lock.

- **CSV export neutralizes spreadsheet formulas.** A label, account,
  category or note starting with `=`, `+`, `-`, `@`, tab or CR is prefixed
  with `'`, so a transfer reference such as `=HYPERLINK(…)` no longer runs
  when the export is opened in a spreadsheet. Amounts stay numbers.

- **MCP hardening.** With `HOOPOE_STATEMENTS_DIR` set,
  `reconcile_statement` only reads PDFs whose real path is inside it
  (absolute paths, `../` and symlinks out are refused). Replayed request
  envelopes are refused, and every authentication failure returns the same
  `401 authentication failed`, so usernames with MCP enabled can no longer
  be probed.

- **Backup destinations can no longer target the host itself, hang, or inject
  commands.** WebDAV URLs and FTP hosts that resolve to loopback, link-local
  (including the 169.254.169.254 cloud metadata address) or unspecified
  addresses, including IPv4-mapped IPv6 forms, are refused on save, on the
  test write and before every upload, list and delete; the check runs after
  DNS resolution and refuses if any resolved address is blocked (private LAN
  addresses stay allowed). FTP connects to the vetted address; WebDAV
  re-checks right before each request and refuses redirects. WebDAV requests
  now time out (30 s, 5 min for uploads) and FTP has connect and command
  timeouts. CR, LF and NUL are rejected in every FTP field and in the WebDAV
  username and subfolder, which closes FTP command injection. The test
  write, run-now and the status API return a short category (connection
  refused, authentication failed, timed out, destination not allowed,
  unexpected response) instead of upstream error text, which is logged
  server-side only.

- **The desktop app now authenticates its own window with a per-launch
  token.** The desktop backend answers every request as the local user, so
  any other process or OS user on the machine could call it through the
  loopback port. The shell now generates a random 256-bit token on every
  launch, passes it to the backend through the `HOOPOE_LAUNCH_TOKEN`
  environment variable (not the command line) and opens its window at
  `/__launch?token=...`, which sets an `HttpOnly`, `SameSite=Strict` session
  cookie. Every other request without that cookie gets 403. `/api/mcp`
  keeps its own envelope authentication and is not affected. The desktop
  backend refuses to start without the token; the LAN/Docker server is
  unchanged.

- **The Discord webhook URL and the CallMeBot API key are now encrypted at
  rest and never returned.** They were stored in plaintext in the settings
  JSON and sent back by `GET /api/settings`. They are now AES-256-GCM
  encrypted under a key derived from `SESSION_SECRET` (like the other
  secrets), the API only reports `hasWebhookUrl` / `hasApiKey`, and the
  Settings page shows "Configured" with Replace / Clear instead of the
  value. Existing plaintext values are encrypted automatically at the next
  start, and a `SESSION_SECRET` rotation re-encrypts them.

- **`/metrics` is disabled unless you configure it (behaviour change).**
  Without `METRICS_TOKEN` the endpoint used to be public and leaked
  cross-user counts and backup timestamps. It now returns 404 when
  `METRICS_TOKEN` is unset. Unauthenticated scrapers will get 404 after
  upgrading: set `METRICS_TOKEN` and send `Authorization: Bearer <token>`,
  or set `METRICS_PUBLIC=true` to keep the old open endpoint (ignored when
  a token is set).

- The LAN/Docker server entry now refuses to start with `AUTH_MODE=none`
  (it listens on all interfaces, which would leave the API open). In
  desktop mode the backend, including the locked-boot unlock screen, now
  answers only requests whose `Host` is `127.0.0.1`, `localhost` or `[::1]`,
  which blocks DNS-rebinding access from web pages.

- An MCP token no longer implies write access to every transaction by
  default (see the read-only scope above).

### Fixed
- **MCP works again end to end.** The bridge and the backend sealed
  requests with different envelope labels, so every MCP call failed with
  401. No token change is needed.

- **Identical same-day transactions are no longer merged on import.** Two
  real transactions sharing account, date, amount and label (two coffees at
  the same price on the same day) used to collapse into one when the file
  had no FITID. Each occurrence is now kept, and re-importing the same file
  still adds nothing. Migration 0050 converts the existing keys in place;
  backups taken before it restore correctly.

- **Restoring a backup no longer breaks bank sync.** A restore used to
  empty the bank account mappings (single-user installs) or unmap them
  (multi-user), so connections stayed but synced nothing. The mappings are
  now kept and re-linked to the restored account with the same name. Links
  whose account name is not in the backup stay unmapped and are listed in
  the restore response as `unlinkedBankAccounts`.

- **Reports.** The balance timeseries now includes transactions before the
  selected window in its running total; the envelope report counts split
  transactions per split category; invalid dates (2026-02-30, month 13)
  answer 400 instead of 500 or a mislabelled period; the categories report
  sorts totals numerically (-50 after -5).

- **Imports.** camt skips pending entries and decodes entities / CDATA;
  a zero debit no longer hides the credit in CSV / XLSX, and blank amount
  rows are skipped; XLSX archives are bounded against zip bombs; OFX
  decodes windows-1252 and the XML prolog encoding and accepts a leading
  `+`; corrupt photo uploads answer 400; the watch folder ignores symlinks,
  files still being copied and oversize files.

- **Loans and goals.** The flat insurance amount of a loan is saved and
  restored again (it was silently dropped, falling back to rate-based
  insurance); amounts too large for the database answer 400 instead of 500.

- **Recurring.** A detected series keeps its essential / discretionary tag
  when detection reruns after an import, and detection is much faster on
  large histories (it took about 8 s for 6,000 distinct merchants).

### Dependencies
- Backend: zod 4, pdfjs-dist 6, csv-parse 7, @fastify/multipart 10,
  @fastify/compress 9, drizzle-orm 0.45, sharp 0.35, eslint 10.
- Frontend: React 19, react-router 7, i18next 27, Vite / Vitest updates,
  eslint 10.
- MCP bridge: zod 4, TypeScript 7. Website: React 19, TypeScript 7.
- Docker images build on Node 26; desktop crates and GitHub Actions
  updated.
- **Production dependencies updated to clear the non-breaking npm
  advisories**, and **Dependabot** now opens weekly grouped update PRs for
  npm (backend, frontend, mcp, website), cargo, GitHub Actions and Docker
  base images.

## [1.0.0-rc.10] - 2026-10-20

Re-cut of rc.9 — same product. rc.9 was never published: its Release
workflow failed on the macOS desktop job, so **read the
[1.0.0-rc.9](https://github.com/Gekkotron/Hoopoe/blob/v1.0.0-rc.10/CHANGELOG.md#100-rc9---2026-10-20)
section for the full list of changes since rc.8 and the upgrade notes**
(desktop data-folder move, Docker image names, one-time sign-in).

### Fixed
- **macOS app aborted at launch** with `invalid icon`. The new hoopoe
  icons were 16 bits per channel, and the embedded window icon then had
  twice the bytes Tauri expects. The desktop icons are now 8-bit RGBA, and
  a test checks the embedded icon's size.

## [1.0.0-rc.9] - 2026-10-20

First release under the **Hoopoe** name (formerly Athena Accounting /
Athena Ledger), and the first feature release since rc.5: loans, investment
valuations, a reworked Dashboard, Discord notifications and four new import
formats.

### Upgrading
- **Desktop:** the app is now *Hoopoe* (`com.gekkotron.hoopoe.desktop`).
  On first launch it moves your existing data folder from
  `com.athena.accounting.desktop` to the new location automatically. Quit
  the old *Athena Accounting* app first; if it is still running, Hoopoe
  refuses to start rather than open an empty install. The old app bundle
  can be deleted afterwards (on macOS it sits next to `Hoopoe.app`).
- **Docker:** images are now published as
  `ghcr.io/gekkotron/hoopoe-backend` / `hoopoe-frontend`. `update.sh` and
  `update-release.sh` remove the old `athena-ledger-*` image tags after a
  healthy upgrade.
- **Everyone signs in once more:** the session cookie is now `hoopoe.sid`.
  2FA pairings, bank connections, backup destinations and MCP tokens are
  kept, because their encryption keys deliberately keep the old derivation
  salts.
- Prometheus metrics are renamed `athena_*` → `hoopoe_*`; update any
  dashboards or alerts that use them.
- New backups are named `hoopoe-backup-*.enc.json`; retention still rotates
  older `athena-*` files.

### Added
- **Loans.** A new *Prêts* page with loan cards, a detail drawer
  (cumulative capital / interest / insurance chart, periods and full
  amortisation schedule) and an editor with live preview. Insurance can be
  rate-based on initial or remaining capital, revised annually, or a fixed
  monthly amount. The *Et si…* panel compares a scenario's end date,
  monthly payment and total cost with the current loan, a loan's payment
  can be changed from a given date, and a simulation can be converted into
  a real loan. Loans are included in backup export and
  restore. Migrations `0048_loans.sql`, `0049_loans_insurance_amount.sql`.
- **Investment valuations.** Record the current value of investment and
  savings accounts. Cards show *Versé* (amount paid in) and the plus-value,
  and a new hideable Dashboard *Placements* section charts value against
  contributions. Migration `0047_account_valuations.sql`.
- **Dashboard:** a Total · Placé · Bloqué · Disponible breakdown under the
  hero, a sticky section nav, a shared chart-scope bar, content-shaped
  loading skeletons, and *Réglages → Dashboard* toggles to hide any
  section.
- **Accounts:** IBAN on each card with a copy button (masked in privacy
  mode), editable on manual accounts.
- **Transactions:** a type filter (income / expense / transfer) and a
  *Non catégorisées* toggle, also applied to the CSV export.
- Global `?` keyboard-shortcut cheat sheet.
- New hoopoe icon and an animated splash screen on cold start.
- The backend advertises `hoopoe.local` over mDNS on the LAN
  (`HOOPOE_MDNS`, `HOOPOE_MDNS_HOSTNAME`; Docker needs host networking for
  this).
- **Discord notifications.** A new *Discord (webhook)* channel in
  *Réglages → Notifications → Canaux* posts alerts to a Discord channel
  via a webhook URL (restricted to Discord webhook endpoints), with the same privacy masks
  and per-minute rate limit as the WhatsApp channel.
- **Four new import formats land together.** Hoopoe now reads **QIF**
  (Quicken Interchange Format — Bank/CCard/Cash/Oth sections, FR+US
  decimal/date variants), **MT940** (SWIFT pre-ISO20022 bank statements —
  `:61:` + `:86:` with structured-subfield stripping, UTF-8 / Windows-1252
  auto-decode, YY ≥ 80 → 19xx century rule, bank reference used as
  dedup fingerprint), **Excel `.xlsx`** (via `exceljs` — Open XML only,
  reuses the CSV header-detection heuristic for date/label/`Montant`
  or `Débit`+`Crédit` columns, Excel serial dates and real Date cells
  both recognised, header row scanned in the first 20 rows), and
  **BAI2** (US cash-management — `01`/`02`/`03`/`16`/`88` records, type
  codes `100–399` credits and `400–699` debits, cents→decimal, date
  from `02` group header, bank-ref dedup fingerprint).
- Migration `0046_import_format_qif_mt940_xlsx_bai2.sql` extends the
  `import_format` Postgres enum with the four new values.

### Changed
- Renamed the app to **Hoopoe** everywhere: UI, docs, packages, GitHub
  repository (`Gekkotron/Hoopoe`), images, TOTP issuer for new
  enrolments, metrics and on-disk filenames (`athena.db` → `hoopoe.db`,
  renamed in place at boot).
- Upload form `accept` list now covers `.qif`, `.mt940`, `.sta`,
  `.swift`, `.xlsx`, `.bai`, `.bai2` in addition to the previously
  supported extensions.
- Accounts page uses two columns on wide screens and lists closed accounts
  last.

### Fixed
- Signing in or verifying 2FA could immediately sign you back out when
  requests were still in flight (e.g. the PWA precache). The session cookie
  is now only sent when the session changes.
- Logging out could be undone by a request that finished after it, and the
  pre-login session id stayed valid after rotation.
- *Revenu moyen mensuel* counts only income categories.
- The Dashboard *Placements* chart only offers investment and locked
  accounts, including for *Tous les comptes*.
- Transactions: the category select is sized to its selected option.
- Tips tour: Esc closes the bubble once its anchor has rendered.
- Release smoke scripts and MCP docs now use the Hoopoe data folder and
  file names.

### Documentation
- README landing-page one-liners, the Supported Formats table in
  `docs/users/importing.md` (also plugging the previously-undocumented
  CAMT row), the walkthrough intro, and the dropzone label (EN + FR)
  now list the four new formats. Roadmap trimmed — CAMT/MT940/QIF are
  shipped; QBO and FinTS remain. (`c96a607`)
- README `## Documentation` section repositioned just under
  `## Try the demo`, so readers see where the full docs live before
  scrolling through Install / Architecture / Features. (`e96f635`)
- Added a shields.io button for the documentation link mirroring the
  Try the demo badge — same `for-the-badge` style and `#8b5cf6`
  accent so the two landing sections read as a visual family.
  (`391c8cd`)
- Release note `docs/RELEASES/v1.0.0-desktop-rc9.md` published,
  covering the import-formats expansion with manual
  cross-platform verification checklist. (`d7ae176`)

### Notes
- Legacy binary `.xls` (BIFF) is deliberately **not** supported —
  `exceljs` only reads Open XML. Re-save as `.xlsx` in Excel or
  LibreOffice. Chosen over SheetJS to keep a single actively-maintained
  spreadsheet dependency.
- FinTS / HBCI (German/Austrian online banking) is a client-server
  protocol with its own session, encryption, and TAN flow — closer in
  shape to the Enable Banking bank-sync than to a file parser, so
  deferred to a later release.

## [1.0.0-rc.8] - 2026-10-04

Re-cut of rc.7 — same product; the rc.7 Release workflow got past the
smoke step but then failed again on the Linux desktop job because
Tauri's AppImage bundler exits opaquely on `ubuntu-24.04` runners
(`APPIMAGE_EXTRACT_AND_RUN=1` applied, same `failed to run linuxdeploy`
with linuxdeploy's own stderr swallowed). rc.8 structurally removes
the problem by shipping Linux as `.deb` instead of `.AppImage`.

### Changed
- **Linux desktop bundle format: `.deb` (was `.AppImage`).** `.deb`
  installs via `dpkg -i`, has no equivalent to the linuxdeploy chain,
  and is the right primary format for the self-host audience
  (Debian / Ubuntu / most LAN appliances). AppImage can be
  reintroduced as a secondary bundle once the linuxdeploy story is
  sorted upstream.
- **Installed-app smoke (Linux)** updated to install the `.deb` via
  `dpkg -i` (with `apt-get install -f` fallback for runtime deps)
  and resolve the launched binary via `dpkg -L` — no AppImage extract
  needed, and `$APP_PID` is now the real app process directly.

## [1.0.0-rc.7] - 2026-10-04

Re-cut of rc.6 — same product; the rc.6 Release workflow got past the
sidecar smoke step but then failed on the Linux desktop job when
`linuxdeploy` (shipped as an AppImage) couldn't run on the `ubuntu-24.04`
runner because Noble ships libfuse3 and no libfuse2. rc.7 ships the
same product plus the AppImage-bundler fix.

### Fixed
- **Release pipeline — Linux AppImage on Ubuntu 24.04.** The "Build
  Tauri app" step now exports `APPIMAGE_EXTRACT_AND_RUN=1`, which
  tells `linuxdeploy` to extract itself to a tmpdir and execute
  without needing FUSE. Harmless on macOS / Windows (no AppImage
  invoked there). The symptom this cures is the opaque
  `failed to run linuxdeploy` message Tauri emits when linuxdeploy
  crashes at AppImage mount time.

## [1.0.0-rc.6] - 2026-10-04

Re-cut of rc.5 — the rc.5 release workflow failed on every desktop OS
at the new "Smoke-test bundled sidecar" step and never published a
GitHub release. rc.6 ships the same product plus the release-pipeline
fix below and the post-tag polish listed under *Fixed*.

### Fixed
- **Release pipeline — deterministic sidecar deps.** `build-sidecar.mjs`
  now installs the sidecar from `backend/package-lock.json` via `npm ci`
  instead of lockfile-less `npm install`, so a transitive major-bump can
  no longer silently brick a release build. `content-disposition` is
  pinned to `^2.0.1` in `backend/package.json` as an explicit sentinel
  against the 3.x ESM-only flip that broke rc.5 (`@fastify/static@10.x`
  still CJS-requires it).
- **Release pipeline — smoke diagnostics.** `smoke-encryption.sh` now
  dumps the sidecar's log on the early-exit path too, so a CJS/ESM
  module-load crash is visible in CI directly instead of surfacing as
  a blank "sidecar exited before printing ATHENA_PORT".
- **Browser-only demo — mixed locale.** Category names and the demo
  banner were hard-coded in French and leaked into the English demo;
  both now key off `useLang()` with a shared `i18n-categories.ts` map.
  Playwright locale pinned to `fr-FR` so the French assertion set
  stays stable across runners.
- **Dashboard — Sankey panel edge.** Added an 8-px horizontal inset
  so end stubs no longer kiss the panel border on narrow widths.

### Changed
- **README above-the-fold** — tightened the first screen for the
  r/selfhosted announcement (full-Sankey hero, Sponsor badge next to
  the install trio, concise value prop).

## [1.0.0-rc.5] - 2026-10-02

### Added
- **TOTP 2FA**: optional second factor on sign-in using any RFC 6238
  authenticator app (Google Authenticator, Aegis, 1Password, …). Enroll
  from *Paramètres → Sécurité* with a QR code and a one-time verification;
  recovery codes are generated once at setup for lost-device access. The
  login flow steps up to a code prompt only when 2FA is active for the
  account. User documentation in EN + FR.
- **Rule-driven auto-splits**: a categorization rule can now split a
  matched transaction into N parts (percent or fixed amount per leg) and
  emit them atomically on import, cutting the manual split-editor dance
  for recurring multi-category spends (groceries + household, …). New
  *Split editor* in the rule form, with validation that legs sum to the
  original amount. User documentation in EN + FR.
- **Notifications**: alerts for big transactions, low balances, envelope
  overspend, and bank-sync failures. Configurable per account with a
  privacy toggle. Alerts can also be routed to **WhatsApp via CallMeBot**
  as a server-side side-channel (fire-and-forget request, same privacy
  masks as the toast and browser channels), with a rolling one-minute
  rate limit (`Max notifications per minute`, `0` = no limit) that
  applies to the WhatsApp channel only. The *Notification du navigateur*
  tip is reframed as a generic browser-permission guide (Chrome HTTP flag
  kept as a side note). See [docs/users/notifications.md](docs/users/notifications.md).
- **Budgets paradigm picker**: `/budgets` now lands on a two-tile picker
  (*Caps* vs *Envelopes*) that explains each approach instead of silently
  redirecting. Sub-routes still deep-link straight to a view. Caps auto-
  expands the "unbudgeted categories" suggestions on a first visit, and
  the Envelopes empty state now describes how envelopes materialize
  (from categorized transactions) instead of a mysterious CTA.
- **Dashboard — "All available accounts" scope**: new scope on the
  balance chart that includes every open account and *steps up* as
  blocked-money lock periods expire (so the curve reflects usable
  liquidity over time). Excludes investment accounts.
- **Accounts — closing date + "Fermé" badge**: a *Date de fermeture*
  field in the edit form flags an account as closed; the card shows a
  small *Closed* badge next to the currency. Purely visual — balance
  math, bank sync, and lists are unaffected.

### Changed
- **Forecast — Recurrent tab** unified on the average-based projection,
  dropping the old recurring-detector output path for a single
  explainable model. The Recurrent and Averages tabs now share display
  currency and midnight-boundary refresh behaviour.
- **Réglages icon** in the sidebar swapped from a gear SVG to a sliders
  icon, matching the "settings as adjustments" metaphor used throughout
  the app.

### Fixed
- **Dashboard chart**: the "All available accounts" curve correctly
  excludes investment accounts from the usable-liquidity line.
- **Insights / Forecast**: the Insights and Forecast cards now refresh
  across the midnight boundary and re-key on `displayCurrency` so a
  currency switch in Settings propagates without a manual reload.
- **Dates across the app**: UTC-based "today" defaults replaced with
  local-calendar helpers (dashboard windows, duplicates cutoff,
  notifications opening-date auto-heal, transaction-modal parse). A
  late-evening entry in a positive-UTC-offset timezone no longer slips
  into "tomorrow" on the chart.
- **Rules**: labels on `RuleCreateForm` wired up via `htmlFor`/`id` so
  screen readers announce the matching field.

### Security
- **Session secret**: every desktop install now generates a cryptographic
  random `SESSION_SECRET` at first launch (with a one-shot migration for
  pre-existing installs), replacing the hardcoded default. Prevents
  cross-install session forgery.
- **TOTP replay guard**: a verified code is marked used for its ±1
  acceptance window so a replay inside the 90 s overlap is rejected.
- **Login timing**: the user and TOTP SELECTs now run in parallel so the
  response time no longer leaks whether 2FA is enabled on an account.
- **Recovery codes**: verification uses constant-time comparison to
  close a theoretical timing side-channel on the lookup path.
- **Debug routes**: the `/__debug/current-code` test helper is now dual-
  gated on `NODE_ENV=test` **and** `ATHENA_TEST_ROUTES=1`, so a
  misconfigured prod deploy can't accidentally expose it.

### Performance
- **Frontend startup**: route-level `React.lazy` split brings the entry
  bundle from **477 kB → 58 kB** — first paint on cold caches is
  measurably snappier, and heavy routes (Imports, Rules, Settings)
  stream in on demand.
- **Reference-data queries**: `staleTime` + `select` sweep across the
  reference-data hooks removes the thrash on every route change (same
  data was being refetched + rerendered dozens of times per minute).
- **Transactions list**: row-level `useMemo` on derived deps + wrapping
  `TransactionRow` in `React.memo` cuts recompute on large pages.
- **Server compression**: `@fastify/compress` now serves brotli + gzip
  responses — API payloads are 60–80% smaller over the wire.
- **Attachments**: upload path streams the request body straight to disk
  instead of the previous "insert row, then UPDATE with the file"
  dance — one round-trip, half the DB churn.
- **Imports — list endpoint**: cursor pagination on `GET /api/imports`
  with a *Load more* UI, and a collapsed N+1 that was issuing one query
  per returned row.
- **Imports — post-commit**: envelope and preference fan-out batched;
  bulk `INSERT` sweep for restore + import write paths; categorization
  UPDATE collapsed into a single statement per batch.
- **Duplicates detection**: clustering pushed into SQL with a bounded
  time window — on large ledgers the panel loads in a second instead of
  stalling on a client-side pass.
- **Tri assignments**: `/api/tri/assign` wrapped in a single transaction
  and batched instead of one write per row.
- **Recurring detection**: `runRecurringDetection` batches its writes.
- **Recategorize**: split-emit fan-out collapsed into 3 bulk statements.

### Internal
- Frontend split sweep against the ESLint `max-lines 300` cap:
  `Accounts`, `Rules`, `AccountForm`, `Categories`, `RemoteBackupCard`,
  `Tri`, `Plafonds`, `SettingsBankSync`, `TransactionModal` all broken
  into focused submodules without behaviour changes.
- `runImport` split into five focused modules; `err: unknown` + narrowing
  helpers in the three `catch` blocks.
- Full-stack Playwright suite re-aligned after the hub reshuffle
  (`/imports → /data/imports`, `/rules → /rules/list`) and the TOTP /
  rate-limit changes.
- Backend/frontend DB-integration suites caught up to prod schema
  shape; backend ESLint back to zero warnings, frontend swept of nine
  stale warnings.
- `AUTH_RATE_LIMIT_MAX` override exposed for e2e; demo mode gates
  `/api/notifications/stream` behind `VITE_DEMO`.
- User docs: Rules → auto-splits (EN + FR), Auth → TOTP 2FA (EN + FR),
  Budgets walkthrough updated for the paradigm picker, Accounts for the
  Closed badge, Notifications for CallMeBot.

## [1.0.0-rc.4] - 2026-08-12

### Added
- **Remote backup** (new): scheduled shipment of an encrypted ledger dump
  to a local folder, a **WebDAV** server, or an **FTP** box (with a
  native passive-mode client, primarily tested against Freebox). A
  *Settings → Remote backup* card lets you configure the destination,
  pick the daily hour, trigger an immediate backup, and inspect the
  status of the last run. Secrets (password, passphrase) are encrypted
  at rest with AES-256-GCM; the scheduler can be disabled via
  `BACKUP_AUTO=0`. When re-saving a destination, leaving the password
  field blank keeps the stored secret. User documentation in EN + FR,
  with a dedicated Freebox FTP guide.
- **Sankey**: hovering any root (Expenses / Income) now expands the
  breakdown into subcategories in the tooltip, not just the "Others"
  tail. Shared palette so colors stay consistent between a root and its
  children.
- **Footer bar**: direct link to the documentation, with an anchor
  computed from the active route (for example, on *Rules*, the link
  points straight to the Rules section). The footer *Hoopoe* logo
  routes back to the dashboard.

### Changed
- **Reports — `internal transfer` inheritance**: when a parent category
  is flagged as an internal transfer (e.g. *Savings*), its children
  (Crypto, PEA, …) are now treated as such without ticking each one.
  The `/api/reports/categories` API returns the effective flag (own OR
  the parent's, 2-level hierarchy max), which the *Averages* tiles, the
  Insights card, the per-category donut, and the Sankey consume as-is —
  no more leakage into expense / income totals.

### Fixed
- Bank sync: a server restart after today's scheduled sync no longer
  triggers a second automatic sync 5 minutes after boot. The scheduler
  now primes its anti-duplicate guard from the last `lastSyncedAt`
  persisted in the database — if an account has already been synced
  today, the post-boot catch-up is skipped. The catch-up after an
  overnight server shutdown is unchanged (the first sync of an account
  never synced before still fires at startup).
- Charts: the "Last N months" periods now cover N **full calendar
  months** rather than a rolling window in fixed days; a partial current
  month no longer skews comparisons.
- Charts: the per-category donut excludes categories flagged as
  *internal transfer*, which were artificially inflating the pie.
- Insights: the "price hike" card only considers expense series (income
  has no "climbing price").
- Lock screen: the *Sign out* button on the overlay now actually pulls
  the overlay along with it (clean redirect, no more orphan locked
  screen after sign-out).
- Lock screen: a successful sign-in clears any stale lock flag left
  over from a previous session.
- Rules: the delete cross stays visible on rule chips (flat view and
  per-category view), for consistent affordance with the other chips.
- Sankey: more air between ribbons (vertical spacing bumped from 6 to
  10 px) to lift the crowded-nodes feel in the expenses column.
- Sankey: labels now "breathe" inside the colored ribbons — the minimum
  node height goes from 28 to 40 px, giving 7 px of top/bottom margin
  around the name and amount (versus 1 px before) on small categories
  that used to touch the ribbon edges.

## [1.0.0-rc.3] - 2026-08-03

### Added
- **Lock screen**: after 5 minutes of inactivity (or a click on the eye
  button), the app locks behind a server-verified password prompt — it
  replaces the old privacy mode which only blurred amounts and unblurred
  itself without authentication. The current page, filters, and in-flight
  drafts survive the lock; a reload (F5) or app relaunch starts locked.
  Keyboard navigation is trapped inside the dialog (focus can't escape
  to the blurred app).
- Desktop: optional **lock password**, set in *Settings → Lock password*
  (set / change / remove). As long as no password is set, locking stays
  inactive. Recovery procedure documented in *Security and privacy* in
  case of a forgotten password.
- Updated *Security and privacy* documentation (FR + EN): how locking
  works, honest threat model (protects against the passer-by at the
  keyboard, not against disk access), desktop recovery.

### Changed
- The eye button now **locks immediately** — no more masking/revealing
  without authentication; masked now means locked.
- Online demo: locking disabled (no password to type in).

### Fixed
- Backend tests: the full PGlite suite (`RUN_DB_TESTS=1`) goes back to
  green — the environment used to freeze on first import and ignored
  the `AUTH_MODE` overrides from test files (test-only refresh
  mechanism), and PGlite emits SQL code `23001` where Postgres emits
  `23503` for deleting a still-referenced account (both now return the
  expected 409).
- API: the password verification endpoint can no longer return a 500
  when called through the internal MCP channel (explicit guard, clean
  401).

## [1.0.0-rc.2] - 2026-08-03

First **unified** release: a single `vX.Y.Z` tag now publishes one
release page that carries the desktop installers (`.dmg` macOS,
`.AppImage` Linux, `.exe` Windows) as attachments **and** the GHCR
Docker images. The separate `v*-desktop*` tag channel is retired; the
repo's "Latest" badge will always point to the newest stable version.

### Added
- Bank sync: **configurable fetch hour** directly in the *Data → Bank
  sync* tab (per-user setting, 02:00 default). The scheduler applies a
  catch-up at startup: a server left on continuously syncs at the
  chosen hour, a desktop app closed overnight catches up on its next
  launch.
- Bank sync: display of the **last** and **next** automatic fetch in
  the tab.
- Bank sync: **warning banner** when a consent expires within 14 days —
  in addition to the amber pill already shown on each connection — so
  you can reconnect the bank before the interruption.

### Fixed
- Transactions: checkpoint pins and the drift warning no longer show
  up when a search or a filter (category, amount, source file) truncates
  the visible days. The "end of day" of the filtered view could be a
  mid-day row: false drift reported, and a pin placed there would have
  frozen an intermediate balance. The BALANCE column is still shown —
  its values are computed server-side over the full history and stay
  correct under any filter.
- Docker images: build stages pinned to `$BUILDPLATFORM` — multi-arch
  publishing used to spend 90+ minutes emulating the frontend build
  under QEMU; it now takes ~2 minutes.
- Backend tests: `npx vitest run` works again without any environment
  variable (session secret and PGlite driver defaulted in the suite
  setup).

### Changed
- Unified release workflow: the desktop matrix (sidecar build, bundle
  smoke, Tauri build, installed-app smoke) lives in `release.yml`;
  publishing is gated on **all** artifacts.
- Desktop versioning aligned with the tag: `tauri.conf.json` now
  carries the bare `X.Y.Z` (no more `-desktop-rcN` versions).

## [1.0.0-rc.1] - 2026-07-31

First release candidate of the family server (Docker). Desktop
binaries follow their own tag channel (`v*-desktop*`).

### Added
- Optional bank sync via Enable Banking (personal credentials,
  read-only): *Data → Bank sync* tab, nightly sync disable-able
  (`BANK_SYNC_AUTO=0`), same pipeline as file imports (deduplication,
  rules, transfers, recurrences). See `docs/users/bank-sync.md`.
- Dashboard: balance projection based on per-account monthly averages
  (a "sawtooth" curve stitched without vertical jumps).
- Transactions: keyboard shortcuts on the list (navigation, edit,
  delete, search), 5-second undo window after a single or bulk delete,
  amber warning on divergent checkpoints, editable checkpoint date.
- Rules: "Transfers" tab to manage the keywords used to detect internal
  transfers.
- Accounts: help tooltip with examples on the Type field.
- Publishing a GitHub release from a `vX.Y.Z` tag
  (`.github/workflows/release.yml`), with notes automatically extracted
  from this file.
- Multi-arch Docker images (amd64 + arm64) published to GHCR on every
  release, and `docker-compose.release.yml` to spin up the stack
  without a local build (version pinnable via `ATHENA_VERSION`).
- End-to-end tests: full-stack Playwright suite (real backend +
  Postgres) in CI, and installed-app smoke (dmg/AppImage/NSIS) in the
  desktop release workflow.

### Fixed
- Backend tests in CI: test-file serialization
  (`fileParallelism: false`) — the files share the same Postgres
  database and several were running global `db.delete(users|accounts)`,
  which wiped the other files' fixtures in parallel and broke ~65
  tests with FK violations.
- "Today" fields computed against the local calendar day rather than
  UTC.
- Import preview: table kept in date order in the presence of
  duplicates.
- Account type translated on the Accounts page card.

### Changed
- Node 20 → 22 in the CI workflows and the base Docker images.

## [1.0.0-desktop-rc1] - 2026-07-23

Second desktop pre-release after `v1.0.0-desktop-beta1`. See
`docs/RELEASES/v1.0.0-desktop-rc1.md` for the full list.

### Security
- Non-root container + nginx security headers.
- `/metrics` option gated by a bearer token for Prometheus on the LAN.
- Rejection of ReDoS-risk regex patterns when creating a rule.
- Per-`userId` scoping on the Rules endpoints (IDOR).

### Fixed
- Accounting corrections: `transaction + splits` atomicity,
  transactional `unlink + delete`, race-safe `envelopes.bumpBy`,
  timeseries clipped to the requested period, account merge refused
  when `opening_date` differs.
- FR decimals: `parseDecimal` on Accounts inputs, no more `×100` in
  CSV import under comma mode.
- Docusaurus: `LedgerStrip` moved out of `pages/` so it isn't routed
  as a page.

### Added
- 8 new guided tours (envelopes, rules/list, …).
- Transactions section in Settings with a default account,
  preselected in new transactions.
- "Pin" toggle replacing the checkpoint checkbox, floating info-tip
  explaining the BALANCE column.

### Changed
- ESLint 9 enabled with a 300-line cap per source file, run in CI
  before the type-check.
- `Layout.tsx` and the Transactions page split into focused submodules;
  hooks extracted (`useAccountsReorder`, `useCategoriesDrag`,
  `useDuplicatesMutations`, `useBalanceChartInteractions`, …).
- Shared API contracts grouped under `shared/api-contracts`;
  `parseId`/`isPgError` centralized + global error handler.
