import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { __setLookupForTests, __setNetGuardBypassForTests } from '../src/domain/backup/net-guard.js';
import { DestinationNotAllowedError } from '../src/domain/backup/errors.js';
import { asBuffer, createFtpProvider } from '../src/domain/backup/ftp.js';
import { BackupProviderError } from '../src/domain/backup/providers.js';
import { startFakeFtp, type FakeFtp } from './helpers/fake-ftp.js';

const NAME = 'hoopoe-backup-2026-08-05-030000.enc.json';

let ftp: FakeFtp;
beforeEach(async () => {
  ftp = await startFakeFtp();
});
afterEach(async () => {
  await ftp.close();
});

const cfg = (over: Record<string, unknown> = {}) => ({
  host: '127.0.0.1',
  port: ftp.port,
  username: 'freebox',
  subdir: null as string | null,
  ...over,
});

describe('ftp provider', () => {
  it('logs in, sets binary mode, and uploads via a dot-free temp name + rename', async () => {
    // The fake server rejects dot-prefixed names like the real Freebox does
    // (dev.freebox.fr FS#3196) — this test fails if the temp name regresses
    // to a hidden-file convention.
    const p = createFtpProvider(cfg(), 'p4ss');
    await p.upload(NAME, Buffer.from('{"v":"enc1"}'));
    expect(ftp.files.get(NAME)?.toString()).toBe('{"v":"enc1"}');
    expect(ftp.files.has(`hoopoe-tmp-${NAME}`)).toBe(false);
    expect(ftp.log).toContain('USER freebox');
    expect(ftp.log).toContain('TYPE I');
    expect(ftp.log).toContain(`STOR hoopoe-tmp-${NAME}`);
    expect(ftp.log).toContain(`RNFR hoopoe-tmp-${NAME}`);
    expect(ftp.log).toContain(`RNTO ${NAME}`);
  });

  it('a refused upload surfaces the server reply text, not just a code', async () => {
    const ro = await startFakeFtp({ readOnly: true });
    try {
      const p = createFtpProvider({ ...cfg(), port: ro.port }, 'p4ss');
      await expect(p.upload(NAME, Buffer.from('x'))).rejects.toThrow(/550 .*access denied/);
    } finally {
      await ro.close();
    }
  });

  it('creates the subdir with MKD when CWD fails, then retries', async () => {
    const p = createFtpProvider(cfg({ subdir: 'athena' }), 'p4ss');
    await p.upload(NAME, Buffer.from('x'));
    expect(ftp.dirs.has('athena')).toBe(true);
    const cwds = ftp.log.filter((l) => l.startsWith('CWD athena'));
    expect(ftp.log).toContain('MKD athena');
    expect(cwds.length).toBe(2); // failed CWD, then post-MKD CWD
    expect(ftp.files.has(NAME)).toBe(true);
  });

  it('maps a wrong password to a readable authentication error', async () => {
    const p = createFtpProvider(cfg(), 'wrong');
    await expect(p.upload(NAME, Buffer.from('x'))).rejects.toThrow(/authentication failed/i);
  });

  it('list() returns only backup-named files, sorted', async () => {
    ftp.files.set(NAME, Buffer.from('x'));
    ftp.files.set('hoopoe-backup-2026-08-04-030000.enc.json', Buffer.from('x'));
    ftp.files.set('film-vacances.mkv', Buffer.from('not ours'));
    const p = createFtpProvider(cfg(), 'p4ss');
    expect(await p.list()).toEqual(['hoopoe-backup-2026-08-04-030000.enc.json', NAME]);
  });

  it('remove() deletes a file and tolerates a missing one', async () => {
    ftp.files.set(NAME, Buffer.from('x'));
    const p = createFtpProvider(cfg(), 'p4ss');
    await p.remove(NAME);
    expect(ftp.files.has(NAME)).toBe(false);
    await expect(p.remove('hoopoe-backup-2020-01-01-000000.enc.json')).resolves.toBeUndefined();
  });

  it('a connection refused surfaces as BackupProviderError', async () => {
    const closedPort = ftp.port;
    await ftp.close();
    const p = createFtpProvider(cfg({ port: closedPort }), 'p4ss');
    await expect(p.list()).rejects.toThrow(BackupProviderError);
    ftp = await startFakeFtp(); // afterEach closes it again
  });
});

describe('ftp provider hardening', () => {
  it.each([
    ['username', { username: 'a\r\nDELE x' }],
    ['host', { host: '127.0.0.1\r\nQUIT' }],
    ['subdir', { subdir: 'ok\nMKD evil' }],
    ['username (NUL)', { username: 'a\0b' }],
  ])('rejects CR/LF/NUL in the %s before connecting', async (_what, over) => {
    const p = createFtpProvider(cfg(over), 'p4ss');
    await expect(p.upload(NAME, Buffer.from('x'))).rejects.toThrow(/forbidden characters/);
    expect(ftp.log).toEqual([]);
  });

  it('rejects CR/LF in the password before connecting', async () => {
    const p = createFtpProvider(cfg(), 'p4ss\r\nDELE x');
    await expect(p.list()).rejects.toThrow(/forbidden characters/);
    expect(ftp.log).toEqual([]);
  });

  describe('network policy', () => {
    beforeEach(() => __setNetGuardBypassForTests(false));
    afterEach(() => {
      __setLookupForTests(null);
      __setNetGuardBypassForTests(true);
    });

    it('refuses a loopback / link-local host without opening a socket', async () => {
      for (const host of ['127.0.0.1', '169.254.169.254', '::1']) {
        const p = createFtpProvider(cfg({ host }), 'p4ss');
        await expect(p.upload(NAME, Buffer.from('x'))).rejects.toBeInstanceOf(DestinationNotAllowedError);
      }
      expect(ftp.log).toEqual([]);
    });

    it('refuses a hostname that resolves to loopback', async () => {
      __setLookupForTests((async () => [{ address: '127.0.0.1', family: 4 }]) as unknown as Parameters<
        typeof __setLookupForTests
      >[0]);
      const p = createFtpProvider(cfg({ host: 'nas.example' }), 'p4ss');
      await expect(p.list()).rejects.toBeInstanceOf(DestinationNotAllowedError);
      expect(ftp.log).toEqual([]);
    });
  });

  it('classifies a refused connection', async () => {
    const dead = await startFakeFtp();
    const port = dead.port;
    await dead.close();
    const p = createFtpProvider(cfg({ port }), 'p4ss');
    expect(await p.list().catch((e) => e.category)).toBe('connection refused');
  });
});

describe('asBuffer', () => {
  it('passes a Buffer chunk through unchanged', () => {
    const b = Buffer.from([0x32, 0x32, 0x30]);
    expect(asBuffer(b)).toBe(b);
  });

  it('turns a string chunk into latin1 bytes, as the control channel decodes them', () => {
    expect(asBuffer('220 é\r\n')).toEqual(Buffer.from([0x32, 0x32, 0x30, 0x20, 0xe9, 0x0d, 0x0a]));
  });
});
