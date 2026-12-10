// update.sh (the build-from-source updater) must not report success for a
// stack that never became healthy, and must take a pg_dump before the new
// containers start migrating the database.
//
// The script is run for real from a temp copy, with git/docker replaced by
// stubs on PATH, so nothing touches the network or a daemon. The docker stub
// appends every call to calls.log so the tests can check what ran, and in
// which order.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(repoRoot, 'update.sh');

// The Docker test image (Dockerfile `test` stage) copies only backend/ and is
// node:alpine without bash, so update.sh is unreachable there. Skip rather
// than fail; the GitHub CI job runs from a full checkout and covers it.
const hasBash = spawnSync('bash', ['-c', 'exit 0']).status === 0;
const canRun = existsSync(script) && hasBash;

// Behaviour knobs for the docker stub, read from the environment:
//   STUB_DB_DOWN=1  → `ps -q db` prints nothing (db container not running)
//   STUB_DUMP_EMPTY=1 → pg_dump writes nothing
//   STUB_UP_FAILS=1 → `up` exits 1 (what `up --wait` does on an unhealthy service)
const DOCKER_STUB = `echo "$*" >> "$STUB_LOG"
case "$*" in
  *"ps -q db"*) [ "$STUB_DB_DOWN" = 1 ] || echo db-container-id ;;
  *"ps -q backend"*|*"ps -q frontend"*) ;;
  *"exec -T db"*) [ "$STUB_DUMP_EMPTY" = 1 ] || echo '-- PostgreSQL database dump' ;;
  *"compose up"*) [ "$STUB_UP_FAILS" = 1 ] && exit 1 ;;
esac
exit 0`;

const STUBS: Record<string, string> = {
  git: `case "$*" in
  "rev-parse HEAD") echo 0123456789abcdef ;;
esac
exit 0`,
  docker: DOCKER_STUB,
};

let work: string;

function mode(path: string): string {
  return (statSync(path).mode & 0o777).toString(8);
}

function run(env: Record<string, string> = {}, args: string[] = []): SpawnSyncReturns<string> {
  return spawnSync('bash', ['-c', 'umask 022; exec ./update.sh "$@"', 'update.sh', ...args], {
    cwd: work,
    env: {
      ...process.env,
      PATH: `${join(work, 'stub-bin')}:${process.env.PATH}`,
      STUB_LOG: join(work, 'calls.log'),
      ...env,
    },
    encoding: 'utf8',
  });
}

function runOk(env: Record<string, string> = {}, args: string[] = []): SpawnSyncReturns<string> {
  const res = run(env, args);
  expect(res.status, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`).toBe(0);
  return res;
}

function calls(): string[] {
  const log = join(work, 'calls.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}

function dumps(): string[] {
  const dir = join(work, 'backups');
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.sql')) : [];
}

beforeEach(() => {
  if (!canRun) return;
  work = mkdtempSync(join(tmpdir(), 'hoopoe-update-'));
  copyFileSync(script, join(work, 'update.sh'));
  chmodSync(join(work, 'update.sh'), 0o755);
  mkdirSync(join(work, 'stub-bin'));
  for (const [name, body] of Object.entries(STUBS)) {
    const p = join(work, 'stub-bin', name);
    writeFileSync(p, `#!/bin/sh\n${body}\n`);
    chmodSync(p, 0o755);
  }
});

afterEach(() => {
  if (!canRun) return;
  rmSync(work, { recursive: true, force: true });
});

describe.skipIf(!canRun)('update.sh safety backup', () => {
  it('writes a timestamped dump into backups/, owner-only', () => {
    runOk();
    const files = dumps();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^hoopoe-\d{4}-\d{2}-\d{2}-\d{6}-pre-update\.sql$/);
    expect(readFileSync(join(work, 'backups', files[0]!), 'utf8')).toContain('PostgreSQL database dump');
    expect(mode(join(work, 'backups'))).toBe('700');
    expect(mode(join(work, 'backups', files[0]!))).toBe('600');
  });

  it('locks down a backups/ dir that already exists with open permissions', () => {
    mkdirSync(join(work, 'backups'));
    chmodSync(join(work, 'backups'), 0o755);
    runOk();
    expect(mode(join(work, 'backups'))).toBe('700');
  });

  it('dumps before the new containers start (and migrate)', () => {
    runOk();
    const log = calls();
    const dump = log.findIndex((c) => c.includes('exec -T db'));
    const up = log.findIndex((c) => c.includes('compose up'));
    expect(dump).toBeGreaterThanOrEqual(0);
    expect(up).toBeGreaterThan(dump);
  });

  it('skips the dump when HOOPOE_NO_BACKUP=1', () => {
    const res = runOk({ HOOPOE_NO_BACKUP: '1' });
    expect(dumps()).toHaveLength(0);
    expect(calls().some((c) => c.includes('exec -T db'))).toBe(false);
    expect(res.stdout).toMatch(/backup skipped/);
  });

  it('skips the dump with --no-backup', () => {
    runOk({}, ['--no-backup']);
    expect(dumps()).toHaveLength(0);
  });

  it('skips the dump when the db container is not running', () => {
    const res = runOk({ STUB_DB_DOWN: '1' });
    expect(dumps()).toHaveLength(0);
    expect(res.stdout).toMatch(/db container not running/);
  });

  it('aborts before restarting anything when the dump comes back empty', () => {
    const res = run({ STUB_DUMP_EMPTY: '1' });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/empty/);
    expect(calls().some((c) => c.includes('compose up'))).toBe(false);
  });
});

describe.skipIf(!canRun)('update.sh health wait', () => {
  it('brings the stack up with --wait and a bounded --wait-timeout', () => {
    runOk();
    const up = calls().find((c) => c.includes('compose up'));
    expect(up).toMatch(/--wait(\s|$)/);
    expect(up).toMatch(/--wait-timeout 300(\s|$)/);
  });

  it('takes the timeout from HOOPOE_WAIT_TIMEOUT', () => {
    runOk({ HOOPOE_WAIT_TIMEOUT: '90' });
    expect(calls().find((c) => c.includes('compose up'))).toMatch(/--wait-timeout 90(\s|$)/);
  });

  it('exits non-zero and never reports success when a container is not healthy in time', () => {
    const res = run({ STUB_UP_FAILS: '1' });
    expect(res.status).not.toBe(0);
    expect(res.stdout).not.toMatch(/Update complete/);
    expect(res.stderr).toMatch(/did not become healthy/);
    expect(res.stderr).toMatch(/logs backend/);
  });

  it('reports success once the stack is healthy', () => {
    expect(runOk().stdout).toMatch(/Update complete/);
  });
});
