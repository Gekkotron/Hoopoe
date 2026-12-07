// Integrity checks for the Node runtime that build-sidecar.mjs bundles.
//
// nodejs.org publishes a SHASUMS256.txt next to every release. The archive we
// download is checked against the line that names it, and for versions listed
// in SHASUMS_PINS the SHASUMS256.txt itself is checked against a hash committed
// here, so a tampered mirror can't swap the archive and its checksum together.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';

// sha256 of https://nodejs.org/dist/<version>/SHASUMS256.txt. Add the new
// version's line when bumping NODE_VERSION in build-sidecar.mjs:
//   curl -fsSL https://nodejs.org/dist/<version>/SHASUMS256.txt | shasum -a 256
export const SHASUMS_PINS = {
  'v22.23.5': '658770bd465343e4bf441d22e89e7d944244b37041695f3f2a85b53d1a84b53f',
};

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** The sha256 that a SHASUMS256.txt lists for `archive`. Throws if not listed exactly once. */
export function expectedSha256(shasumsText, archive) {
  const hits = shasumsText
    .split(/\r?\n/)
    .map((line) => line.trim().match(/^([0-9a-f]{64})\s+\*?(\S+)$/i))
    .filter((m) => m && m[2] === archive);
  if (hits.length === 0) throw new Error(`${archive} is not listed in SHASUMS256.txt`);
  if (hits.length > 1) throw new Error(`${archive} is listed ${hits.length} times in SHASUMS256.txt`);
  return hits[0][1].toLowerCase();
}

export function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')));
  });
}

export async function verifyFileSha256(file, expected) {
  const actual = await sha256File(file);
  if (actual !== expected.toLowerCase()) {
    throw new Error(`checksum mismatch for ${file}: expected ${expected.toLowerCase()}, got ${actual}`);
  }
}

/**
 * true if `version` has a pin and the SHASUMS256.txt matches it, false if the
 * version has no pin (the caller decides whether that is acceptable). Throws
 * on a mismatch.
 */
export function checkShasumsPin(shasumsText, version, pins = SHASUMS_PINS) {
  const pinned = pins[version];
  if (!pinned) return false;
  const actual = sha256(shasumsText);
  if (actual !== pinned) {
    throw new Error(`SHASUMS256.txt for ${version} does not match the pinned hash: expected ${pinned}, got ${actual}`);
  }
  return true;
}
