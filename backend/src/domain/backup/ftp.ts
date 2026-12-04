import { createConnection, type Socket } from 'node:net';
import { isBackupFilename } from './dump.js';
import { BackupProviderError, categorizeNetworkError } from './errors.js';
import { hasControlChars, resolveAllowedAddresses } from './net-guard.js';
import { assertPlainName, type BackupProvider } from './providers.js';

// Minimal FTP client for the FTP backup destination — the Freebox's disk
// only speaks FTP/SMB (no WebDAV), and FTP is the one of those a Node
// process can reach without a host-level mount. Plain FTP, passive mode,
// no npm dependency (same ethos as the WebDAV provider over fetch). The
// password travels cleartext on the LAN — the UI says so — but the
// payload is always a sealed enc1 envelope.
//
// Command surface: USER/PASS, TYPE I, PASV, CWD/MKD, STOR (to a temp name,
// then RNFR/RNTO so a dropped connection never leaves a truncated file
// under a trusted name), NLST, DELE, QUIT.

// Connect ceiling, and idle ceiling for every later command / data transfer.
export const FTP_CONNECT_TIMEOUT_MS = 15_000;
export const FTP_COMMAND_TIMEOUT_MS = 30_000;

export type FtpDialConfig = {
  host: string;
  port: number;
  username: string;
  subdir: string | null;
};

type Reply = { code: number; text: string };

// First line of a reply — servers put the actionable part there (e.g. the
// Freebox's "550 /Disque dur/x: access denied").
function replyLine(r: Reply): string {
  return r.text.split('\n')[0] ?? String(r.code);
}

// `address` is an already-vetted IP literal (see resolveAllowedAddresses), so
// the socket never re-resolves a name behind the guard's back.
function dial(address: string, port: number, what: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = createConnection({ host: address, port });
    s.setTimeout(FTP_CONNECT_TIMEOUT_MS);
    s.once('connect', () => {
      s.setTimeout(FTP_COMMAND_TIMEOUT_MS);
      resolve(s);
    });
    s.once('timeout', () => {
      s.destroy();
      reject(new BackupProviderError(`ftp ${what}: connection timed out`, 'timed out'));
    });
    s.once('error', (e) =>
      reject(new BackupProviderError(`ftp ${what}: ${e.message}`, categorizeNetworkError(e))),
    );
  });
}

// Lockstep control-connection wrapper: one command in flight at a time,
// replies parsed per RFC 959 (multiline "NNN-…" until a final "NNN " line).
class FtpConn {
  private buf = '';
  private replyLines: string[] = [];
  private pending: Reply[] = [];
  private waiter: { resolve: (r: Reply) => void; reject: (e: Error) => void } | null = null;
  private err: Error | null = null;

  constructor(private socket: Socket) {
    socket.setTimeout(FTP_COMMAND_TIMEOUT_MS);
    socket.on('timeout', () =>
      this.fail(new BackupProviderError('ftp: control connection timed out', 'timed out')),
    );
    socket.on('error', (e) =>
      this.fail(new BackupProviderError(`ftp: ${e.message}`, categorizeNetworkError(e))),
    );
    socket.on('close', () =>
      this.fail(new BackupProviderError('ftp: connection closed unexpectedly', 'connection failed')),
    );
    socket.on('data', (chunk) => this.onData(asBuffer(chunk)));
  }

  private fail(err: Error): void {
    if (this.err) return;
    this.err = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(err);
    }
  }

  private onData(chunk: Buffer): void {
    this.buf += chunk.toString('latin1');
    let idx;
    while ((idx = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, idx).replace(/\r$/, '');
      this.buf = this.buf.slice(idx + 1);
      this.replyLines.push(line);
      if (/^\d{3} /.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), text: this.replyLines.join('\n') };
        this.replyLines = [];
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w.resolve(reply);
        } else {
          this.pending.push(reply);
        }
      }
    }
  }

  response(): Promise<Reply> {
    const queued = this.pending.shift();
    if (queued) return Promise.resolve(queued);
    if (this.err) return Promise.reject(this.err);
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
    });
  }

  cmd(command: string): Promise<Reply> {
    // Defence in depth: the zod layer already refuses these in every field.
    if (hasControlChars(command)) {
      return Promise.reject(new BackupProviderError('ftp: command contains forbidden characters'));
    }
    this.socket.write(command + '\r\n');
    return this.response();
  }

  async cmdExpect(command: string, okCodes: number[], what: string): Promise<Reply> {
    const r = await this.cmd(command);
    if (!okCodes.includes(r.code)) throw new BackupProviderError(`ftp ${what}: ${replyLine(r)}`);
    return r;
  }

  // Best-effort teardown — the session already succeeded or failed.
  quit(): void {
    try {
      this.socket.write('QUIT\r\n');
    } catch {
      /* already gone */
    }
    this.socket.destroy();
  }
}

// Opens the passive-mode data connection. Deliberately dials the control
// connection's vetted address rather than the IP advertised in the 227
// reply — NATted servers advertise addresses the client can't reach, and
// honouring it would let a server redirect us to a blocked address.
async function pasv(conn: FtpConn, host: string): Promise<Socket> {
  const r = await conn.cmd('PASV');
  const m = /\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/.exec(r.text);
  if (r.code !== 227 || !m) throw new BackupProviderError(`ftp pasv: ${replyLine(r)}`);
  const port = Number(m[5]) * 256 + Number(m[6]);
  return dial(host, port, 'data connection');
}

async function enterDir(conn: FtpConn, subdir: string | null): Promise<void> {
  const segments = (subdir ?? '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  for (const seg of segments) {
    const r = await conn.cmd(`CWD ${seg}`);
    if (r.code === 250) continue;
    // Missing directory — create it then retry once (mirror of the WebDAV
    // provider's MKCOL-on-409).
    await conn.cmd(`MKD ${seg}`);
    await conn.cmdExpect(`CWD ${seg}`, [250], 'cwd');
  }
}

async function withFtp<T>(
  cfg: FtpDialConfig,
  password: string,
  fn: (conn: FtpConn, address: string) => Promise<T>,
): Promise<T> {
  for (const v of [cfg.host, cfg.username, password, cfg.subdir ?? '']) {
    if (hasControlChars(v)) {
      throw new BackupProviderError('ftp: destination field contains forbidden characters');
    }
  }
  // Vet the resolved addresses and connect to the vetted IP itself, so a
  // DNS answer that changes between the check and the connect is harmless.
  const [address] = await resolveAllowedAddresses(cfg.host);
  const socket = await dial(address!, cfg.port, 'connect');
  const conn = new FtpConn(socket);
  try {
    const greeting = await conn.response();
    if (greeting.code !== 220) throw new BackupProviderError(`ftp greeting: ${replyLine(greeting)}`);
    let r = await conn.cmd(`USER ${cfg.username}`);
    if (r.code === 331) r = await conn.cmd(`PASS ${password}`);
    if (r.code !== 230) {
      throw new BackupProviderError(`ftp login: authentication failed (${r.code})`, 'authentication failed');
    }
    await conn.cmdExpect('TYPE I', [200], 'binary mode');
    await enterDir(conn, cfg.subdir);
    return await fn(conn, address!);
  } finally {
    conn.quit();
  }
}

function sendAll(data: Socket, bytes: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    data.once('error', (e) =>
      reject(new BackupProviderError(`ftp data connection: ${e.message}`, categorizeNetworkError(e))),
    );
    data.once('timeout', () => {
      data.destroy();
      reject(new BackupProviderError('ftp data connection timed out', 'timed out'));
    });
    data.end(new Uint8Array(bytes), () => resolve());
  });
}

// Socket 'data' is typed string | Buffer; it is only a string after
// setEncoding(), which this client never calls.
export function asBuffer(chunk: string | Buffer): Buffer {
  return typeof chunk === 'string' ? Buffer.from(chunk, 'latin1') : chunk;
}

function readAll(data: Socket): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    data.on('data', (c) => chunks.push(asBuffer(c)));
    data.once('error', (e) =>
      reject(new BackupProviderError(`ftp data connection: ${e.message}`, categorizeNetworkError(e))),
    );
    data.once('timeout', () => {
      data.destroy();
      reject(new BackupProviderError('ftp data connection timed out', 'timed out'));
    });
    data.once('end', () => resolve(Buffer.concat(chunks)));
  });
}

export function createFtpProvider(cfg: FtpDialConfig, password: string): BackupProvider {
  return {
    async upload(name, bytes) {
      assertPlainName(name);
      await withFtp(cfg, password, async (conn, address) => {
        // No leading dot: the Freebox FTP server refuses hidden names
        // outright (dev.freebox.fr FS#3196). The prefix keeps the partial
        // file out of isBackupFilename's pattern, so pruning and restore
        // guidance never see it.
        const tmp = `hoopoe-tmp-${name}`;
        const data = await pasv(conn, address);
        const r = await conn.cmd(`STOR ${tmp}`);
        if (r.code !== 125 && r.code !== 150) {
          data.destroy();
          throw new BackupProviderError(`ftp upload: ${replyLine(r)}`);
        }
        await sendAll(data, bytes);
        const done = await conn.response();
        if (done.code !== 226 && done.code !== 250) {
          throw new BackupProviderError(`ftp upload: ${replyLine(done)}`);
        }
        await conn.cmdExpect(`RNFR ${tmp}`, [350], 'rename');
        await conn.cmdExpect(`RNTO ${name}`, [250], 'rename');
      });
    },
    async list(filter = isBackupFilename) {
      return withFtp(cfg, password, async (conn, address) => {
        const data = await pasv(conn, address);
        const r = await conn.cmd('NLST');
        // Some servers 450/550 an empty directory instead of sending an
        // empty listing.
        if (r.code === 450 || r.code === 550) {
          data.destroy();
          return [];
        }
        if (r.code !== 125 && r.code !== 150) {
          data.destroy();
          throw new BackupProviderError(`ftp list: ${replyLine(r)}`);
        }
        const listing = await readAll(data);
        const done = await conn.response();
        if (done.code !== 226 && done.code !== 250) {
          throw new BackupProviderError(`ftp list: ${replyLine(done)}`);
        }
        return listing
          .toString('latin1')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .map((l) => l.split('/').filter(Boolean).pop() ?? '')
          .filter(filter)
          .sort();
      });
    },
    async remove(name) {
      assertPlainName(name);
      await withFtp(cfg, password, async (conn) => {
        const r = await conn.cmd(`DELE ${name}`);
        // 550 = already gone — deletion is idempotent, same as the other
        // providers.
        if (r.code !== 250 && r.code !== 550) {
          throw new BackupProviderError(`ftp delete: ${replyLine(r)}`);
        }
      });
    },
  };
}
