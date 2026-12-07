// Guards the Docker packaging: reproducible installs (npm ci from the
// lockfile), base images pinned by digest, and health-gated startup. Nothing
// here builds an image; it reads the Dockerfiles and compose files as text.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

const DOCKERFILES = ['backend/Dockerfile', 'frontend/Dockerfile'];
const COMPOSE_FILES = ['docker-compose.yml', 'docker-compose.release.yml'];

// Inside the Dockerfile `test` stage only backend/ is in the build context,
// so the repo-level files are absent there: skip rather than fail.
const haveRepo = existsSync(join(repoRoot, 'docker-compose.yml'));

/** Lines of one top-level service block (2-space indented key) in a compose file. */
function serviceBlock(compose: string, name: string): string {
  const lines = compose.split('\n');
  const start = lines.findIndex((l) => l === `  ${name}:`);
  if (start < 0) throw new Error(`service ${name} not found`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^ {2}\S/.test(l) || /^\S/.test(l));
  return rest.slice(0, end < 0 ? undefined : end).join('\n');
}

describe.skipIf(!haveRepo)('Docker packaging', () => {
  describe.each(DOCKERFILES)('%s', (file) => {
    const text = haveRepo ? read(file) : '';
    const instructions = text.split('\n').filter((l) => !l.trimStart().startsWith('#'));

    it('installs from the lockfile with npm ci, never npm install', () => {
      const runs = instructions.filter((l) => /\bnpm (install|i|ci)\b/.test(l));
      expect(runs.length).toBeGreaterThan(0);
      for (const l of runs) expect(l).toMatch(/\bnpm ci\b/);
    });

    it('pins every external base image by version tag and digest', () => {
      const froms = instructions.filter((l) => /^FROM\s/i.test(l));
      const stageNames = froms
        .map((l) => /\bAS\s+(\S+)/i.exec(l)?.[1])
        .filter((s): s is string => !!s);
      for (const l of froms) {
        const image = l
          .replace(/^FROM\s+/i, '')
          .replace(/--platform=\S+\s+/, '')
          .split(/\s+/)[0]!;
        if (stageNames.includes(image)) continue; // FROM <earlier stage>
        expect(image, l).toMatch(/:[0-9][^@]*@sha256:[0-9a-f]{64}$/);
      }
    });

    it('declares a HEALTHCHECK', () => {
      expect(instructions.some((l) => /^HEALTHCHECK\s/.test(l))).toBe(true);
    });
  });

  describe.each(COMPOSE_FILES)('%s', (file) => {
    const text = haveRepo ? read(file) : '';

    it('gives the backend its own healthcheck', () => {
      // Declared in compose, not only in the image, so `service_healthy`
      // also works with GHCR images published before the HEALTHCHECK landed.
      const backend = serviceBlock(text, 'backend');
      expect(backend).toMatch(/\n {4}healthcheck:\n {6}test:/);
      expect(backend).toContain('/health');
    });

    it('starts the frontend only once the backend is healthy', () => {
      const frontend = serviceBlock(text, 'frontend');
      expect(frontend).toMatch(/depends_on:\n {6}backend:\n {8}condition: service_healthy/);
    });

    it('starts the backend only once the database is healthy', () => {
      const backend = serviceBlock(text, 'backend');
      expect(backend).toMatch(/depends_on:\n {6}db:\n {8}condition: service_healthy/);
    });
  });
});
