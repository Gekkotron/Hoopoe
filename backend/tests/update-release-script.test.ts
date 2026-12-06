// update-release.sh writes a plaintext pg_dump of the whole database into
// ./backups/ before every upgrade. That dump must be private to the host
// user (dir 0700, file 0600) whatever the caller's umask, and neither
// backups/ nor .superpowers/ may ever be committed.
//
// The script is run for real from a temp copy, with git/curl/docker
// replaced by stubs on PATH, so nothing touches the network or a daemon.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(repoRoot, 'update-release.sh');

const STUBS: Record<string, string> = {
  git: 'exit 0',
  curl: `case "$*" in
  *api.github.com*) echo '"tag_name": "v9.9.9"' ;;
  */health*) echo '{"status":"ok"}' ;;
esac`,
  // `compose ... ps -q backend` → not running (forces the update path);
  // `ps -q db` → running (forces the backup); `exec ... pg_dump` → a dump.
  docker: `case "$*" in
  *"ps -q db"*) echo db-container-id ;;
  *"ps -q backend"*) ;;
  *"exec -T db"*) echo '-- PostgreSQL database dump' ;;
esac
exit 0`,
};

let work: string;

function mode(path: string): string {
  return (statSync(path).mode & 0o777).toString(8);
}

function runScript(): void {
  const res = spawnSync('bash', ['-c', 'umask 022; exec ./update-release.sh'], {
    cwd: work,
    env: { ...process.env, PATH: `${join(work, 'stub-bin')}:${process.env.PATH}` },
    encoding: 'utf8',
  });
  expect(res.status, `stdout:\n${res.stdout}\nstderr:\n${res.stderr}`).toBe(0);
}

function dumps(): string[] {
  return readdirSync(join(work, 'backups')).filter((f) => f.endsWith('.sql'));
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'hoopoe-update-release-'));
  copyFileSync(script, join(work, 'update-release.sh'));
  chmodSync(join(work, 'update-release.sh'), 0o755);
  writeFileSync(join(work, '.env'), 'SESSION_SECRET=0123456789abcdef\nHOOPOE_VERSION=1.0.0\n');
  mkdirSync(join(work, 'stub-bin'));
  for (const [name, body] of Object.entries(STUBS)) {
    const p = join(work, 'stub-bin', name);
    writeFileSync(p, `#!/bin/sh\n${body}\n`);
    chmodSync(p, 0o755);
  }
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('update-release.sh safety backup', () => {
  it('writes the dump owner-only even under a permissive umask', () => {
    runScript();
    const files = dumps();
    expect(files).toHaveLength(1);
    expect(mode(join(work, 'backups'))).toBe('700');
    expect(mode(join(work, 'backups', files[0]))).toBe('600');
  });

  it('locks down a backups/ dir that already exists with open permissions', () => {
    mkdirSync(join(work, 'backups'));
    chmodSync(join(work, 'backups'), 0o755);
    runScript();
    expect(mode(join(work, 'backups'))).toBe('700');
    expect(mode(join(work, 'backups', dumps()[0]))).toBe('600');
  });
});

describe('.gitignore', () => {
  it.each(['backups/hoopoe-2026-12-06-1200-pre-1.0.0.sql', '.superpowers/brainstorm/notes.md'])(
    'ignores %s',
    (path) => {
      // check-ignore exits 0 when the path is ignored, 1 when it is not.
      const out = execFileSync('git', ['check-ignore', '--no-index', path], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(out.trim()).toBe(path);
    },
  );
});
