// Sweepers and schedulers read and write the database, so they must start
// only after runMigrations() has succeeded. build() runs before migrations in
// the server entry, so it must not start them; startBackgroundJobs() is the
// explicit post-migration hook (T-201).
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/domain/imports/pdf/draft-sweeper.js', () => ({ startDraftSweeper: vi.fn() }));
vi.mock('../src/domain/imports/watch-folder.js', () => ({ startWatchFolder: vi.fn() }));
vi.mock('../src/domain/imports/bank-sync.js', async (orig) => ({
  ...(await orig<typeof import('../src/domain/imports/bank-sync.js')>()),
  startBankSyncScheduler: vi.fn(),
}));
vi.mock('../src/domain/backup/scheduler.js', () => ({ startBackupScheduler: vi.fn() }));
vi.mock('../src/http/routes/tips/cleanup.js', () => ({
  runOrphanCleanup: vi.fn(async () => ({ scanned: 0, mutated: 0 })),
}));

const { startDraftSweeper } = await import('../src/domain/imports/pdf/draft-sweeper.js');
const { startWatchFolder } = await import('../src/domain/imports/watch-folder.js');
const { startBankSyncScheduler } = await import('../src/domain/imports/bank-sync.js');
const { startBackupScheduler } = await import('../src/domain/backup/scheduler.js');
const { runOrphanCleanup } = await import('../src/http/routes/tips/cleanup.js');
const { build, startBackgroundJobs } = await import('../src/buildServer.js');

const jobs = [startDraftSweeper, startWatchFolder, startBankSyncScheduler, startBackupScheduler];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('background jobs start after migrations', () => {
  it('build() starts no sweepers or schedulers', async () => {
    const app = await build({ logger: false });
    try {
      for (const job of jobs) expect(job).not.toHaveBeenCalled();
      expect(runOrphanCleanup).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('startBackgroundJobs() starts every sweeper and scheduler once', async () => {
    const app = await build({ logger: false });
    try {
      startBackgroundJobs(app);
      for (const job of jobs) {
        expect(job).toHaveBeenCalledTimes(1);
        expect(job).toHaveBeenCalledWith(app);
      }
    } finally {
      await app.close();
    }
  });
});
