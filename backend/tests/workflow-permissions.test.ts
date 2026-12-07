import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Least-privilege guard for GitHub Actions tokens. Every workflow starts
// read-only and any write scope is granted on the one job that needs it, so
// the `npm ci` postinstall scripts that run in other jobs never hold a token
// that can push code, publish packages or deploy Pages.
//
// The workflow files follow a fixed layout (2-space indent, block-style
// mappings), so a small line-based reader is enough and avoids a YAML
// dependency.

const workflowsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.github',
  'workflows',
);

type Scopes = Record<string, string>;

/** Finds a `permissions:` key indented exactly `indent` spaces within
 *  lines [from, to) and reads its scopes. Returns null when there is none. */
function readPermissions(lines: string[], from: number, to: number, indent: number): Scopes | null {
  const header = ' '.repeat(indent) + 'permissions:';
  for (let i = from; i < to; i++) {
    const line = lines[i];
    if (line.trimEnd() === header) {
      const scopes: Scopes = {};
      for (let j = i + 1; j < to; j++) {
        const body = lines[j];
        if (body.trim() === '' || body.trim().startsWith('#')) continue;
        const depth = body.length - body.trimStart().length;
        if (depth <= indent) break;
        const m = /^\s+([a-z-]+):\s*([a-z]+)\s*(#.*)?$/.exec(body);
        if (!m) throw new Error(`unparsed permissions line: ${body}`);
        scopes[m[1]] = m[2];
      }
      return scopes;
    }
  }
  return null;
}

function parseWorkflow(file: string) {
  const lines = readFileSync(join(workflowsDir, file), 'utf8').split('\n');
  const jobsAt = lines.findIndex((l) => l.trimEnd() === 'jobs:');
  if (jobsAt < 0) throw new Error(`${file}: no jobs: block`);

  const topLevel = readPermissions(lines, 0, lines.length, 0);

  const jobStarts: { name: string; at: number }[] = [];
  for (let i = jobsAt + 1; i < lines.length; i++) {
    const m = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(lines[i]);
    if (m) jobStarts.push({ name: m[1], at: i });
    else if (/^\S/.test(lines[i])) break;
  }
  const jobs: Record<string, { scopes: Scopes | null; checksOut: boolean }> = {};
  jobStarts.forEach((job, k) => {
    const end = k + 1 < jobStarts.length ? jobStarts[k + 1].at : lines.length;
    jobs[job.name] = {
      scopes: readPermissions(lines, job.at + 1, end, 4),
      checksOut: lines.slice(job.at + 1, end).some((l) => /uses:\s*actions\/checkout@/.test(l)),
    };
  });
  return { topLevel, jobs };
}

const writeScopes = (scopes: Scopes | null) =>
  Object.fromEntries(Object.entries(scopes ?? {}).filter(([, v]) => v === 'write'));

// The only jobs allowed to hold a write scope, and exactly which ones.
const allowedWrites: Record<string, Record<string, Scopes>> = {
  // id-token + attestations sign the build provenance (Sigstore OIDC). They
  // sit on the jobs that publish, never on `desktop`, which runs `npm ci`.
  'release.yml': {
    'docker-images': { packages: 'write', 'id-token': 'write', attestations: 'write' },
    release: { contents: 'write', 'id-token': 'write', attestations: 'write' },
  },
  'docs.yml': {
    deploy: { pages: 'write', 'id-token': 'write' },
  },
};

const workflowFiles = readdirSync(workflowsDir).filter((f) => /\.ya?ml$/.test(f));

describe('GitHub Actions workflow token permissions', () => {
  it('finds the workflow files', () => {
    expect(workflowFiles).toEqual(expect.arrayContaining(['ci.yml', 'docs.yml', 'release.yml']));
  });

  describe.each(workflowFiles)('%s', (file) => {
    const wf = parseWorkflow(file);

    it('declares a read-only workflow-level default', () => {
      expect(wf.topLevel).toEqual({ contents: 'read' });
    });

    it('grants write scopes only on the jobs that need them', () => {
      const granted = Object.fromEntries(
        Object.entries(wf.jobs)
          .map(([name, job]) => [name, writeScopes(job.scopes)] as const)
          .filter(([, w]) => Object.keys(w).length > 0),
      );
      expect(granted).toEqual(allowedWrites[file] ?? {});
    });

    // A job-level block replaces the workflow default wholesale (unlisted
    // scopes become `none`), so a job that narrows its token and checks the
    // repo out must keep `contents` itself.
    it('keeps contents readable on jobs that narrow their token and check out', () => {
      for (const [name, job] of Object.entries(wf.jobs)) {
        if (job.scopes === null || !job.checksOut) continue;
        expect({ job: name, contents: job.scopes.contents }).toEqual({
          job: name,
          contents: expect.stringMatching(/^(read|write)$/),
        });
      }
    });
  });
});
