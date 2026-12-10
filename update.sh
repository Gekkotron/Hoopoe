#!/bin/bash
# Update a build-from-source deployment (docker-compose.yml) to the latest
# commit of the checked-out branch. update-release.sh is the prebuilt-image
# counterpart.
#
# What it does, in order:
#   1. git pull --rebase.
#   2. Exit early if nothing changed and both app containers are running.
#   3. Rebuild the backend and frontend images.
#   4. pg_dump a safety backup into ./backups/ (owner-only, git-ignored)
#      right before the new containers start and run their migrations.
#      Skipped with HOOPOE_NO_BACKUP=1 or --no-backup, or when the db
#      container is not running.
#   5. `docker compose up -d --wait`: returns only once every service is
#      healthy, and fails after HOOPOE_WAIT_TIMEOUT seconds (default 300)
#      otherwise. A backend that can't migrate or reach Postgres makes the
#      script exit non-zero instead of reporting a successful update.
#
# Usage: ./update.sh [--no-backup]
#   env: HOOPOE_NO_BACKUP=1     skip the pg_dump
#        HOOPOE_WAIT_TIMEOUT=N  seconds to wait for healthy containers
set -e

cd "$(dirname "$0")"

NO_BACKUP="${HOOPOE_NO_BACKUP:-0}"
[ "${1:-}" = "--no-backup" ] && NO_BACKUP=1
WAIT_TIMEOUT="${HOOPOE_WAIT_TIMEOUT:-300}"

BEFORE=$(git rev-parse HEAD)
git pull --rebase
AFTER=$(git rev-parse HEAD)

# Are both application containers already running? (db is an unchanged
# Postgres image and is not rebuilt here.)
BACKEND_RUNNING=$(docker compose ps -q backend 2>/dev/null)
FRONTEND_RUNNING=$(docker compose ps -q frontend 2>/dev/null)

if [ "$BEFORE" = "$AFTER" ] && [ -n "$BACKEND_RUNNING" ] && [ -n "$FRONTEND_RUNNING" ]; then
    echo "$(date): No changes and services already running, skipping rebuild."
    exit 0
fi

if [ "$BEFORE" = "$AFTER" ]; then
    echo "$(date): No code changes, but one or more services are not running — starting them."
else
    echo "$(date): Changes detected ($BEFORE -> $AFTER), rebuilding..."
fi

docker compose build --no-cache backend frontend

# --- Safety backup --------------------------------------------------------------
# Taken after the (slow) build and right before `up`, the step that starts the
# new backend and runs its migrations, so the dump also holds anything written
# while the images were building.
DB_RUNNING=$(docker compose ps -q db 2>/dev/null || true)
if [ "$NO_BACKUP" = 1 ]; then
    echo "$(date): backup skipped (HOOPOE_NO_BACKUP=1 / --no-backup)."
elif [ -z "$DB_RUNNING" ]; then
    echo "$(date): db container not running, skipping backup (nothing to dump)."
else
    # The dump is the whole database in plaintext: keep it owner-only. The
    # subshell scopes the umask to the dir and file it creates; chmod fixes a
    # backups/ dir that an older run created world-readable.
    BACKUP="backups/hoopoe-$(date +%F-%H%M%S)-pre-update.sql"
    (
        umask 077
        mkdir -p backups
        chmod 700 backups
        # Single quotes on purpose: POSTGRES_* are set inside the container,
        # not in this shell.
        docker compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > "$BACKUP"
    )
    [ -s "$BACKUP" ] || { echo "backup at $BACKUP is empty, aborting before restarting anything" >&2; exit 1; }
    echo "$(date): backup written to $BACKUP ($(du -h "$BACKUP" | cut -f1))."
fi

# --- Restart and wait for health ------------------------------------------------
# --wait blocks until every service reports healthy (backend: /health, which
# needs migrations done and Postgres reachable; frontend: nginx answering) and
# exits non-zero if one is unhealthy or exits, or after --wait-timeout.
if ! docker compose up -d --build --wait --wait-timeout "$WAIT_TIMEOUT"; then
    echo "$(date): the stack did not become healthy within ${WAIT_TIMEOUT}s, update FAILED." >&2
    docker compose ps >&2 || true
    echo "  inspect with: docker compose logs backend   (or: logs frontend)" >&2
    exit 1
fi
echo "$(date): backend and frontend healthy."

# Prune dangling images left over from --no-cache rebuilds.
docker image prune -f >/dev/null 2>&1 || true
echo "$(date): Dangling images pruned."

# One-shot cleanup of pre-Hoopoe image tags. docker compose derives image
# names from the project name (= lowercased dir name), so a build done
# before the rename lives on as `athena-ledger-{backend,frontend}:latest`
# even after you `mv` the checkout to Hoopoe/ and the new build lands as
# `hoopoe-*`. These no longer have a container pointing at them, so
# `docker image rm` without -f removes them cleanly; `|| true` keeps the
# script going when the image is missing (fresh install) or still in use
# (you're running update.sh before renaming the dir — the current build
# is itself tagged `athena-ledger-*` and `rm` refuses, as it should).
for legacy in athena-ledger-backend athena-ledger-frontend; do
  docker images --format '{{.Repository}}:{{.Tag}}' "$legacy" 2>/dev/null \
    | xargs -r docker image rm >/dev/null 2>&1 || true
done

echo "$(date): Update complete."
