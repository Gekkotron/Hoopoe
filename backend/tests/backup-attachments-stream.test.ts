import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  BackupDecryptError,
  decryptBytes,
  encryptStreamToFile,
} from '../src/http/routes/backup/crypto.js';
import {
  ArchiveTooLargeError,
  parseGzippedJsonToArchive,
} from '../src/domain/backup/attachments-archive.js';

// Streaming half of the attachment-archive pipeline (T-190): the sealed file
// is written chunk by chunk, so it must still open with the one-shot
// decryptBytes the import route uses, and the import must refuse an archive
// that inflates past its cap instead of exhausting memory.

let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'hoopoe-arch-stream-'));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function* chunks(parts: Buffer[]): AsyncGenerator<Buffer> {
  for (const p of parts) yield p;
}

describe('encryptStreamToFile', () => {
  it('writes the same salt|iv|tag|ciphertext layout decryptBytes opens', async () => {
    const parts = [Buffer.from('hello '), Buffer.alloc(200_000, 7), Buffer.from(' world')];
    const out = path.join(dir, 'roundtrip.bin');
    const written = await encryptStreamToFile(chunks(parts), 'stream-passphrase', out);
    const sealed = await readFile(out);
    expect(written).toBe(sealed.length);
    expect(decryptBytes(sealed, 'stream-passphrase').equals(Buffer.concat(parts))).toBe(true);
  });

  it('seals an empty stream into a valid envelope', async () => {
    const out = path.join(dir, 'empty.bin');
    await encryptStreamToFile(chunks([]), 'stream-passphrase', out);
    expect(decryptBytes(await readFile(out), 'stream-passphrase').length).toBe(0);
  });

  it('is authenticated: a wrong passphrase fails', async () => {
    const out = path.join(dir, 'auth.bin');
    await encryptStreamToFile(chunks([Buffer.from('secret')]), 'stream-passphrase', out);
    const sealed = await readFile(out);
    expect(() => decryptBytes(sealed, 'other-passphrase')).toThrowError(BackupDecryptError);
  });
});

describe('parseGzippedJsonToArchive decompressed-size cap', () => {
  const archive = {
    version: 1,
    exportedAt: '2026-12-08T00:00:00.000Z',
    attachments: [
      {
        account: 'A',
        dedupKey: 'k',
        filename: 'f.png',
        mime: 'image/png',
        sizeBytes: 3,
        createdAt: '2026-12-08T00:00:00.000Z',
        bytesBase64: Buffer.from('abc').toString('base64'),
      },
    ],
  };

  it('parses an archive under the cap', () => {
    const gz = gzipSync(Buffer.from(JSON.stringify(archive)));
    expect(parseGzippedJsonToArchive(gz).attachments).toHaveLength(1);
  });

  it('throws ArchiveTooLargeError when the archive inflates past the cap', () => {
    // 1 MB of zeros gzips to about 1 KB: a tiny upload, a large inflation.
    const bomb = gzipSync(Buffer.alloc(1024 * 1024, 0x20));
    expect(bomb.length).toBeLessThan(16 * 1024);
    expect(() => parseGzippedJsonToArchive(bomb, 64 * 1024)).toThrowError(ArchiveTooLargeError);
  });
});
