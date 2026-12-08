import { and, asc, eq } from 'drizzle-orm';
import { constants as bufferConstants } from 'node:buffer';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip, gunzipSync } from 'node:zlib';
import { z } from 'zod';
import { db } from '../../db/client.js';
import { encryptStreamToFile } from '../../http/routes/backup/crypto.js';
import { upgradeLegacyDedupKey } from '../imports/dedup.js';
import {
  accounts,
  transactionAttachments,
  transactions,
} from '../../db/schema.js';
import {
  absPathFor,
  unlinkAttachment,
  writeAttachmentBytes,
} from '../attachments/storage.js';

// Separate archive channel for transaction attachments — receipts, invoices,
// contracts. Kept out of the main JSON dump (see backup/schema.ts) because
// inlining 10 MB × N receipts would blow up the envelope; the archive lives
// in its own encrypted file so users can back up structure + blobs on
// independent cadences. Wire format:
//
//   raw bytes = AES-256-GCM(salt|iv|tag|ciphertext) of gzip(JSON.stringify({
//     version: 1,
//     exportedAt: ISO,
//     attachments: [
//       { account, dedupKey, filename, mime, sizeBytes, createdAt, bytesBase64 },
//       …
//     ],
//   }))
//
// (account, dedupKey) is the natural key linking an archive entry back to
// its restored transaction — same shape restore.ts already uses for
// downstream refs. Attachments whose parent transaction didn't restore are
// silently skipped, matching the codebase's "unknown-name → drop" pattern.

export const ArchivedAttachmentSchema = z.object({
  account: z.string(),
  dedupKey: z.string(),
  filename: z.string(),
  mime: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.string(),
  bytesBase64: z.string(),
});

export const AttachmentsArchiveSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string(),
  attachments: z.array(ArchivedAttachmentSchema),
});

export type AttachmentsArchive = z.infer<typeof AttachmentsArchiveSchema>;

// Seal the caller's attachments into an archive file without holding the
// library in memory: one attachment is read at a time, serialized as the v1
// JSON above, then gzipped and encrypted chunk by chunk into a temp file.
// A row whose file is missing on disk (or a reservation row that never got
// one) is left out and counted under `missing` instead of failing the whole
// export. The caller sends or uploads the file, then calls dispose().
export interface SealedAttachmentsArchive {
  path: string;
  sizeBytes: number;
  included: number;
  missing: number;
  dispose(): Promise<void>;
}

export async function sealAttachmentsArchive(
  uid: number,
  passphrase: string,
): Promise<SealedAttachmentsArchive> {
  const rows = await db
    .select({
      account: accounts.name,
      dedupKey: transactions.dedupKey,
      filename: transactionAttachments.filename,
      mime: transactionAttachments.mime,
      sizeBytes: transactionAttachments.sizeBytes,
      storedPath: transactionAttachments.storedPath,
      createdAt: transactionAttachments.createdAt,
    })
    .from(transactionAttachments)
    .innerJoin(transactions, eq(transactionAttachments.transactionId, transactions.id))
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(eq(transactionAttachments.userId, uid))
    .orderBy(asc(transactionAttachments.id));

  const dir = await mkdtemp(join(tmpdir(), 'hoopoe-attachments-'));
  const dispose = () => rm(dir, { recursive: true, force: true });
  const path = join(dir, 'archive.bin');
  const counts = { included: 0, missing: 0 };
  let sizeBytes = 0;
  try {
    await pipeline(
      Readable.from(archiveJsonChunks(rows, counts)),
      createGzip(),
      async (gzipped: AsyncIterable<Buffer>) => {
        sizeBytes = await encryptStreamToFile(gzipped, passphrase, path);
      },
    );
  } catch (err) {
    await dispose();
    throw err;
  }
  return { path, sizeBytes, ...counts, dispose };
}

type ArchiveRow = {
  account: string;
  dedupKey: string;
  filename: string;
  mime: string;
  sizeBytes: number;
  storedPath: string;
  createdAt: Date;
};

// Emits exactly what JSON.stringify(archive) would, one entry at a time.
async function* archiveJsonChunks(
  rows: ArchiveRow[],
  counts: { included: number; missing: number },
): AsyncGenerator<Buffer> {
  const exportedAt = new Date().toISOString();
  yield Buffer.from(`{"version":1,"exportedAt":${JSON.stringify(exportedAt)},"attachments":[`);
  for (const r of rows) {
    const bytes = await readStoredFile(r.storedPath);
    if (bytes === null) {
      counts.missing++;
      continue;
    }
    const entry: z.infer<typeof ArchivedAttachmentSchema> = {
      account: r.account,
      dedupKey: r.dedupKey,
      filename: r.filename,
      mime: r.mime,
      sizeBytes: r.sizeBytes,
      createdAt: r.createdAt.toISOString(),
      bytesBase64: bytes.toString('base64'),
    };
    yield Buffer.from((counts.included > 0 ? ',' : '') + JSON.stringify(entry));
    counts.included++;
  }
  yield Buffer.from(']}');
}

async function readStoredFile(storedPath: string): Promise<Buffer | null> {
  if (storedPath === '') return null;
  try {
    return await readFile(absPathFor(storedPath));
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw err;
  }
}

// Restore an archive into the caller's user scope. REPLACE semantics matching
// the JSON dump's restore: every current attachment for this user is wiped
// from DB + disk before the archive is applied. Attachments whose parent
// transaction (looked up by natural key) is missing are counted under
// `skipped` and dropped — same convention as budgets/rules restore.
export interface RestoreResult {
  restored: number;
  skipped: number;
}

export async function restoreAttachmentsArchive(
  uid: number,
  archive: AttachmentsArchive,
): Promise<RestoreResult> {
  // 1. Snapshot the user's current on-disk paths BEFORE wiping the DB rows —
  //    we need to unlink them after the DB is clean but before the fresh
  //    writes start (so a re-run of the same archive doesn't collide).
  const before = await db
    .select({ storedPath: transactionAttachments.storedPath })
    .from(transactionAttachments)
    .where(eq(transactionAttachments.userId, uid));

  // 2. Wipe the DB rows. Kept outside a transaction because attachment
  //    restore is idempotent enough at the row grain — a partial failure
  //    leaves rows the user can view/delete, not a broken FK graph.
  await db
    .delete(transactionAttachments)
    .where(eq(transactionAttachments.userId, uid));

  // 3. Best-effort disk cleanup for the paths we just orphaned.
  for (const row of before) {
    await unlinkAttachment(row.storedPath);
  }

  // 4. Build the (account, dedupKey) → transaction id map once. Bounded by
  //    the user's own transaction count — small enough to hold in memory.
  const txRows = await db
    .select({
      id: transactions.id,
      account: accounts.name,
      dedupKey: transactions.dedupKey,
    })
    .from(transactions)
    .innerJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(eq(transactions.userId, uid));

  const txIdByKey = new Map<string, number>();
  for (const t of txRows) {
    txIdByKey.set(`${t.account}::${t.dedupKey}`, t.id);
  }

  // 5. Insert one row per entry, then write bytes to disk. Row-first so the
  //    on-disk filename can derive from the freshly-allocated id.
  let restored = 0;
  let skipped = 0;
  for (const entry of archive.attachments) {
    // Archives taken before migration 0050 carry `hash:` keys.
    const txId = txIdByKey.get(`${entry.account}::${upgradeLegacyDedupKey(entry.dedupKey)}`);
    if (txId == null) {
      skipped++;
      continue;
    }
    const bytes = Buffer.from(entry.bytesBase64, 'base64');
    if (bytes.length !== entry.sizeBytes) {
      // sizeBytes is metadata — trust the actual decoded length for storage
      // but keep the mismatch out of `restored` so callers can flag it.
      skipped++;
      continue;
    }
    const [row] = await db
      .insert(transactionAttachments)
      .values({
        userId: uid,
        transactionId: txId,
        filename: entry.filename,
        mime: entry.mime,
        sizeBytes: bytes.length,
        storedPath: '',
      })
      .returning();
    if (!row) {
      skipped++;
      continue;
    }
    try {
      const rel = await writeAttachmentBytes(uid, row.id, bytes);
      await db
        .update(transactionAttachments)
        .set({ storedPath: rel })
        .where(eq(transactionAttachments.id, row.id));
      restored++;
    } catch {
      // Rollback the reservation row so a disk-write failure doesn't leave
      // a DB row pointing at nothing — same guard used in the upload route.
      await db
        .delete(transactionAttachments)
        .where(and(eq(transactionAttachments.id, row.id), eq(transactionAttachments.userId, uid)));
      skipped++;
    }
  }

  return { restored, skipped };
}

// Import side: the archive is gunzipped and parsed in memory, so the inflated
// size is capped (a small upload can inflate to gigabytes). The cap stays
// under V8's largest string, past which toString() would throw anyway.
export const ARCHIVE_MAX_DECOMPRESSED_BYTES = Math.min(
  512 * 1024 * 1024,
  bufferConstants.MAX_STRING_LENGTH,
);

export class ArchiveTooLargeError extends Error {
  constructor(readonly maxBytes: number) {
    super(`attachments archive inflates past ${maxBytes} bytes`);
    this.name = 'ArchiveTooLargeError';
  }
}

export function parseGzippedJsonToArchive(
  gzipped: Buffer,
  maxBytes: number = ARCHIVE_MAX_DECOMPRESSED_BYTES,
): AttachmentsArchive {
  let raw: Buffer;
  try {
    raw = gunzipSync(gzipped, { maxOutputLength: maxBytes });
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ERR_BUFFER_TOO_LARGE') {
      throw new ArchiveTooLargeError(maxBytes);
    }
    throw err;
  }
  return AttachmentsArchiveSchema.parse(JSON.parse(raw.toString('utf8')));
}
