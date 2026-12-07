import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Guards the PR jobs that cover what the backend/frontend jobs don't: the
// mcp package's tests, the desktop shell's Rust tests, and a Docker image
// build that never pushes. Same line-based reading as
// workflow-permissions.test.ts: ci.yml keeps a fixed 2-space layout.

const ciPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.github',
  'workflows',
  'ci.yml',
);

/** Returns each job's lines, keyed by job id. */
function readJobs(): Record<string, string[]> {
  const lines = readFileSync(ciPath, 'utf8').split('\n');
  const jobsAt = lines.findIndex((l) => l.trimEnd() === 'jobs:');
  if (jobsAt < 0) throw new Error('ci.yml: no jobs: block');
  const jobs: Record<string, string[]> = {};
  let current: string | null = null;
  for (let i = jobsAt + 1; i < lines.length; i++) {
    const line = lines[i];
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (m) {
      current = m[1];
      jobs[current] = [];
    } else if (/^\S/.test(line)) {
      break;
    } else if (current) {
      jobs[current].push(line);
    }
  }
  return jobs;
}

const jobs = readJobs();
const code = (job: string) =>
  (jobs[job] ?? []).filter((l) => !l.trim().startsWith('#')).join('\n');

const newJobs = ['mcp-tests', 'desktop-rust-tests', 'docker-build'];

describe('ci.yml PR coverage jobs', () => {
  it('defines the mcp, Rust and Docker build jobs', () => {
    expect(Object.keys(jobs)).toEqual(expect.arrayContaining(newJobs));
  });

  it('mcp-tests installs, type-checks and runs vitest in mcp/', () => {
    const job = code('mcp-tests');
    expect(job).toMatch(/cache-dependency-path: mcp\/package-lock\.json/);
    expect(job).toMatch(/working-directory: mcp\n\s+run: npm ci/);
    expect(job).toMatch(/working-directory: mcp\n\s+run: npx tsc -p tsconfig\.json --noEmit/);
    expect(job).toMatch(/working-directory: mcp\n\s+run: npx vitest run/);
  });

  it('desktop-rust-tests runs cargo test on an exact toolchain', () => {
    const job = code('desktop-rust-tests');
    expect(job).toMatch(/toolchain: \d+\.\d+\.\d+\s*$/m);
    // tauri-build fails when a bundle resource folder is missing.
    expect(job).toMatch(/mkdir -p desktop\/sidecar frontend\/dist/);
    expect(job).toMatch(/working-directory: desktop\/src-tauri\n\s+run: cargo test --locked/);
  });

  it('docker-build builds both images without pushing or logging in', () => {
    const job = code('docker-build');
    expect(job).toMatch(/dockerfile: backend\/Dockerfile/);
    expect(job).toMatch(/dockerfile: frontend\/Dockerfile/);
    expect(job).toMatch(/uses: docker\/build-push-action@/);
    expect(job).toMatch(/push: false/);
    expect(job).not.toMatch(/push: true/);
    expect(job).not.toMatch(/login-action/);
    expect(job).not.toMatch(/permissions:/);
  });

  // The trailing comment names the ref the SHA came from (a release tag, or
  // a branch for actions that publish none, like dtolnay/rust-toolchain).
  it.each(newJobs)('%s pins every action to a commit SHA', (name) => {
    const uses = (jobs[name] ?? []).filter((l) => /^\s+-?\s*uses:/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const line of uses) {
      expect(line).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # [\w.-]+$/);
    }
  });
});
