// Unit tests for node-checksum.mjs. Run with: node --test desktop/scripts/node-checksum.test.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

import {
  checkShasumsPin,
  expectedSha256,
  sha256File,
  verifyFileSha256,
} from './node-checksum.mjs';

const sha = (data) => createHash('sha256').update(data).digest('hex');

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const SUMS = [
  `${A}  node-v22.0.0-darwin-arm64.tar.xz`,
  `${B}  node-v22.0.0-darwin-arm64.tar.xz.bak`,
  `${'c'.repeat(64)}  node-v22.0.0-win-x64.zip`,
  '',
].join('\n');

describe('expectedSha256', () => {
  it('returns the hash on the line naming the archive exactly', () => {
    assert.equal(expectedSha256(SUMS, 'node-v22.0.0-darwin-arm64.tar.xz'), A);
    assert.equal(expectedSha256(SUMS, 'node-v22.0.0-win-x64.zip'), 'c'.repeat(64));
  });

  it('accepts CRLF line endings', () => {
    assert.equal(expectedSha256(SUMS.replaceAll('\n', '\r\n'), 'node-v22.0.0-win-x64.zip'), 'c'.repeat(64));
  });

  it('throws when the archive is not listed', () => {
    assert.throws(() => expectedSha256(SUMS, 'node-v22.0.0-linux-x64.tar.xz'), /not listed/);
  });

  it('throws when the archive is listed twice', () => {
    const dup = `${SUMS}${B}  node-v22.0.0-win-x64.zip\n`;
    assert.throws(() => expectedSha256(dup, 'node-v22.0.0-win-x64.zip'), /2 times/);
  });
});

describe('file hashing', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'node-checksum-test-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'archive.bin');
  writeFileSync(file, 'hello node');

  it('sha256File hashes the file contents', async () => {
    assert.equal(await sha256File(file), sha('hello node'));
  });

  it('verifyFileSha256 passes on a match (case-insensitive)', async () => {
    await verifyFileSha256(file, sha('hello node').toUpperCase());
  });

  it('verifyFileSha256 throws on a mismatch, naming both hashes', async () => {
    await assert.rejects(verifyFileSha256(file, A), (err) => {
      assert.match(err.message, /checksum mismatch/);
      assert.match(err.message, new RegExp(A));
      assert.match(err.message, new RegExp(sha('hello node')));
      return true;
    });
  });
});

describe('checkShasumsPin', () => {
  const text = 'some sums\n';
  const pins = { 'v22.0.0': sha(text) };

  it('returns true when the version is pinned and the hash matches', () => {
    assert.equal(checkShasumsPin(text, 'v22.0.0', pins), true);
  });

  it('throws when the version is pinned and the hash differs', () => {
    assert.throws(() => checkShasumsPin('tampered\n', 'v22.0.0', pins), /SHASUMS256\.txt for v22\.0\.0/);
  });

  it('returns false for a version with no pin', () => {
    assert.equal(checkShasumsPin(text, 'v22.9.9', pins), false);
  });
});
