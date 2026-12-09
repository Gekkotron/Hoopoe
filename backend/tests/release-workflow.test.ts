import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Integrity guarantees of the tag-triggered release: nothing is published
// before the CI test suites pass on the tagged commit, every release carries
// a SHA256SUMS file for its installers, and every installer and GHCR image
// has a signed build provenance attestation (`gh attestation verify`). The
// workflow only runs on a tag, so these checks are what keep a refactor from
// silently dropping either one. Same line-based reading as
// workflow-permissions.test.ts: release.yml keeps a fixed 2-space layout.

const workflowsDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '.github', 'workflows');
const releaseYml = readFileSync(join(workflowsDir, 'release.yml'), 'utf8');
const ciYml = readFileSync(join(workflowsDir, 'ci.yml'), 'utf8');

/** The text of one job, from its `  name:` line up to the next job. */
function jobBlock(name: string): string {
  const lines = releaseYml.split('\n');
  const jobsAt = lines.findIndex((l) => l.trimEnd() === 'jobs:');
  const start = lines.findIndex((l, i) => i > jobsAt && l.trimEnd() === `  ${name}:`);
  if (start < 0) throw new Error(`release.yml: no job ${name}`);
  let end = start + 1;
  while (end < lines.length && !/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[end])) end++;
  return lines.slice(start, end).join('\n');
}

/** The steps of a job, each as its own text chunk (split on `- name:`/`- uses:`). */
function steps(job: string): string[] {
  return job.split(/\n(?= {6}- )/).slice(1);
}

/** The job ids listed in a job's `needs:` (inline list or single id). */
function needs(job: string): string[] {
  const m = /^ {4}needs:\s*(.+?)\s*$/m.exec(job);
  if (!m) return [];
  return m[1].replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean);
}

/** Every job reachable through `needs:`, transitively. */
function allNeeds(name: string, seen = new Set<string>()): Set<string> {
  for (const dep of needs(jobBlock(name))) {
    if (!seen.has(dep)) {
      seen.add(dep);
      allNeeds(dep, seen);
    }
  }
  return seen;
}

const ATTEST = /uses:\s*actions\/attest-build-provenance@/;

describe('release.yml integrity', () => {
  // A tag must never ship a red tree: the release runs the same suites as
  // CI (backend with Postgres, frontend, both e2e) by calling ci.yml, and
  // every job that publishes something waits for them.
  describe('test gate', () => {
    it('runs the CI workflow as a job', () => {
      expect(jobBlock('tests')).toMatch(/^ {4}uses:\s*\.\/\.github\/workflows\/ci\.yml\s*$/m);
    });

    it('lets ci.yml be called from another workflow', () => {
      const on = /^on:\n([\s\S]*?)\n(?=\S)/m.exec(ciYml)?.[1] ?? '';
      expect(on).toMatch(/^ {2}workflow_call:/m);
    });

    it.each(['docker-images', 'release'])('%s waits for the test suites', (name) => {
      expect([...allNeeds(name)]).toContain('tests');
    });
  });

  describe('release job', () => {
    const job = jobBlock('release');
    const jobSteps = steps(job);
    const indexOf = (re: RegExp) => jobSteps.findIndex((s) => re.test(s));

    it('writes SHA256SUMS over the downloaded installers', () => {
      const step = jobSteps.find((s) => /SHA256SUMS/.test(s) && /sha256sum/.test(s));
      expect(step).toBeDefined();
      expect(step).toMatch(/desktop-assets/);
    });

    it('uploads SHA256SUMS with the installers', () => {
      const publish = jobSteps.find((s) => /softprops\/action-gh-release@/.test(s));
      expect(publish).toMatch(/files:[\s\S]*desktop-assets\/\*/);
      expect(publish).toMatch(/files:[\s\S]*SHA256SUMS/);
    });

    it('attests every installer listed in SHA256SUMS before publishing', () => {
      const attest = jobSteps.find((s) => ATTEST.test(s));
      expect(attest).toMatch(/subject-checksums:\s*SHA256SUMS/);
      expect(indexOf(/sha256sum/)).toBeLessThan(indexOf(ATTEST));
      expect(indexOf(ATTEST)).toBeLessThan(indexOf(/softprops\/action-gh-release@/));
    });
  });

  describe('docker-images job', () => {
    const job = jobBlock('docker-images');
    const jobSteps = steps(job);

    it('attests the pushed image by digest and stores it in the registry', () => {
      const build = jobSteps.find((s) => /docker\/build-push-action@/.test(s));
      const id = /\bid:\s*(\S+)/.exec(build ?? '')?.[1];
      expect(id).toBeDefined();

      const attest = jobSteps.find((s) => ATTEST.test(s));
      expect(attest).toContain(`subject-digest: \${{ steps.${id}.outputs.digest }}`);
      expect(attest).toMatch(/push-to-registry:\s*true/);
    });

    // The owner is "Gekkotron" and an OCI reference must be lowercase:
    // metadata-action lowercases on its own, the attest step does not.
    it('names the attested image in lowercase', () => {
      const attest = jobSteps.find((s) => ATTEST.test(s)) ?? '';
      const ref = /subject-name:\s*\$\{\{ steps\.([\w-]+)\.outputs\.([\w-]+) \}\}/.exec(attest);
      expect(ref).not.toBeNull();
      const producer = jobSteps.find((s) => new RegExp(`\\bid:\\s*${ref![1]}\\b`).test(s));
      expect(producer).toMatch(/tr '\[:upper:\]' '\[:lower:\]'/);
      expect(producer).toMatch(/ghcr\.io\//);
      expect(producer).toMatch(/matrix\.image/);
    });
  });

  it('never attests from the desktop job, which runs every npm postinstall', () => {
    expect(jobBlock('desktop')).not.toMatch(ATTEST);
  });
});
