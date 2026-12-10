#!/usr/bin/env bash
# Runs the installed-app Playwright suite (frontend/e2e-installed/) against
# the desktop sidecar booted the way the Tauri shell boots it: the desktop
# entry (backend/src/entry/tauri.ts), pglite, AUTH_MODE=none, a fresh data
# dir and a per-launch token. CI runs this on every PR (ci.yml,
# "Desktop sidecar e2e"); the release workflow still runs the same suite
# against the real installers (smoke-installed.{sh,ps1}), which adds the Rust
# shell, the packaging and the WebView on top of what this covers.
#
# Usage (from anywhere in the repo):
#   bash desktop/scripts/smoke-sidecar-e2e.sh
#
# Bundle mode: set SIDECAR_DIR=/path/to/desktop/sidecar to run the BUILT
# sidecar (bundled Node + esbuild entry.js + production node_modules, from
# `node desktop/scripts/build-sidecar.mjs`) instead of the tsx dev entry.
# CI uses bundle mode.
#
# Requires: node, frontend deps (npm ci) with a Playwright chromium, a built
# frontend/dist (npm run build), and backend deps in dev mode.
#
# The sidecar's parent watchdog (parentWatchdog.ts) kills it ~2s after its
# parent exits, so it is launched with `( exec … ) &`: this script stays its
# parent for the whole run.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/hoopoe-sidecar-e2e-XXXXXX")"
DATA_DIR="$WORK/data"
LOG="$WORK/sidecar.log"
LAUNCH_TOKEN="$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')"
STATIC_ROOT="$REPO_ROOT/frontend/dist"
SIDECAR_PID=""
mkdir -p "$DATA_DIR"

cleanup() {
  if [ -n "$SIDECAR_PID" ] && kill -0 "$SIDECAR_PID" 2>/dev/null; then
    kill "$SIDECAR_PID" 2>/dev/null || true
    for _ in $(seq 1 20); do
      kill -0 "$SIDECAR_PID" 2>/dev/null || break
      sleep 0.5
    done
    kill -9 "$SIDECAR_PID" 2>/dev/null || true
  fi
  rm -rf "$WORK"
}
trap cleanup EXIT

if [ ! -f "$STATIC_ROOT/index.html" ]; then
  echo "no $STATIC_ROOT/index.html: run \`npm run build\` in frontend/ first" >&2
  exit 1
fi

(
  if [ -n "${SIDECAR_DIR:-}" ]; then
    cd "$SIDECAR_DIR"
    node_bin="./node"
    [ -x "./node.exe" ] && node_bin="./node.exe"
    exec env DATA_DIR="$DATA_DIR" HOOPOE_LAUNCH_TOKEN="$LAUNCH_TOKEN" STATIC_ROOT="$STATIC_ROOT" \
      "$node_bin" entry.js
  else
    cd "$REPO_ROOT/backend"
    exec env DATA_DIR="$DATA_DIR" HOOPOE_LAUNCH_TOKEN="$LAUNCH_TOKEN" STATIC_ROOT="$STATIC_ROOT" \
      node --import tsx src/entry/tauri.ts
  fi
) >"$LOG" 2>&1 &
SIDECAR_PID=$!

# The shell learns the port from the sidecar's HOOPOE_PORT=<n> stdout line,
# or gives up on HOOPOE_FATAL=<reason> (see spawn_sidecar in lib.rs).
PORT=""
for _ in $(seq 1 240); do
  if grep -q '^HOOPOE_FATAL=' "$LOG"; then
    echo "sidecar failed to start:" >&2
    cat "$LOG" >&2
    exit 1
  fi
  if grep -q '^HOOPOE_PORT=' "$LOG"; then
    PORT="$(grep -m1 '^HOOPOE_PORT=' "$LOG" | cut -d= -f2 | tr -d '\r[:space:]')"
    break
  fi
  if ! kill -0 "$SIDECAR_PID" 2>/dev/null; then
    echo "sidecar exited before printing HOOPOE_PORT:" >&2
    cat "$LOG" >&2
    exit 1
  fi
  sleep 0.25
done
if [ -z "$PORT" ]; then
  echo "timed out waiting for HOOPOE_PORT:" >&2
  cat "$LOG" >&2
  exit 1
fi

BASE_URL="http://127.0.0.1:$PORT"
echo "sidecar bound on $BASE_URL"

status=0
(
  cd "$REPO_ROOT/frontend"
  HOOPOE_SMOKE_URL="$BASE_URL" HOOPOE_LAUNCH_TOKEN="$LAUNCH_TOKEN" \
    npx playwright test -c playwright.installed.config.ts
) || status=$?

if [ "$status" -ne 0 ]; then
  echo "--- sidecar log ---" >&2
  cat "$LOG" >&2
  exit "$status"
fi
echo "sidecar e2e passed"
