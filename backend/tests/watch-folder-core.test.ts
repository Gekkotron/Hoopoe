import { describe, it, expect } from 'vitest';
import {
  isCandidateFile,
  isTransientWatchError,
  matchAccountFolder,
  outcomePath,
  resolveWatchOwner,
} from '../src/domain/imports/watch-folder-core.js';

describe('isCandidateFile', () => {
  it('accepts the three importable extensions (case-insensitive)', () => {
    expect(isCandidateFile('releve.ofx')).toBe(true);
    expect(isCandidateFile('releve.OFX')).toBe(true);
    expect(isCandidateFile('releve.qfx')).toBe(true);
    expect(isCandidateFile('export.csv')).toBe(true);
    expect(isCandidateFile('statement.pdf')).toBe(true);
  });

  it('rejects unknown extensions, dotfiles, and already-processed outcomes', () => {
    expect(isCandidateFile('notes.txt')).toBe(false);
    expect(isCandidateFile('photo.jpg')).toBe(false);
    expect(isCandidateFile('.DS_Store')).toBe(false);
    expect(isCandidateFile('.hidden.ofx')).toBe(false);
    expect(isCandidateFile('releve.ofx.imported')).toBe(false);
    expect(isCandidateFile('releve.pdf.failed')).toBe(false);
    expect(isCandidateFile('releve.pdf.needs-template')).toBe(false);
    expect(isCandidateFile('releve.pdf.error.txt')).toBe(false);
  });
});

describe('matchAccountFolder', () => {
  const accounts = [
    { id: 1, userId: 10, name: 'Compte courant' },
    { id: 2, userId: 10, name: 'Livret A' },
    { id: 3, userId: 20, name: 'Épargne Éloïse' },
  ];

  it('matches case- and accent-insensitively', () => {
    expect(matchAccountFolder('compte courant', accounts)).toEqual({ kind: 'ok', accountId: 1, userId: 10 });
    expect(matchAccountFolder('COMPTE COURANT', accounts)).toEqual({ kind: 'ok', accountId: 1, userId: 10 });
    expect(matchAccountFolder('epargne eloise', accounts)).toEqual({ kind: 'ok', accountId: 3, userId: 20 });
    expect(matchAccountFolder('  Livret A ', accounts)).toEqual({ kind: 'ok', accountId: 2, userId: 10 });
  });

  it('reports unmatched folders', () => {
    expect(matchAccountFolder('inconnu', accounts)).toEqual({ kind: 'unmatched' });
  });

  it('reports collisions instead of guessing (same name across users)', () => {
    const colliding = [...accounts, { id: 4, userId: 20, name: 'compte COURANT' }];
    expect(matchAccountFolder('compte courant', colliding)).toEqual({ kind: 'collision' });
  });
});

describe('outcomePath', () => {
  it('appends the outcome suffix to the full path', () => {
    expect(outcomePath('/watch/Compte courant/mai.ofx', 'imported')).toBe('/watch/Compte courant/mai.ofx.imported');
    expect(outcomePath('/watch/a/b.pdf', 'failed')).toBe('/watch/a/b.pdf.failed');
    expect(outcomePath('/watch/a/b.pdf', 'needs-template')).toBe('/watch/a/b.pdf.needs-template');
  });
});

describe('resolveWatchOwner', () => {
  const users = [
    { id: 1, username: 'alice' },
    { id: 2, username: 'bob' },
  ];

  it('uses the configured username', () => {
    expect(resolveWatchOwner(users, 'bob')).toEqual({ kind: 'ok', userId: 2 });
  });

  it('reports a configured username that does not exist', () => {
    expect(resolveWatchOwner(users, 'carol')).toEqual({ kind: 'unknown-user' });
  });

  it('falls back to the only user of a single-user install', () => {
    expect(resolveWatchOwner([users[0]!], undefined)).toEqual({ kind: 'ok', userId: 1 });
    expect(resolveWatchOwner([users[0]!], '')).toEqual({ kind: 'ok', userId: 1 });
  });

  // Folder names alone must never route money data across accounts of
  // different people: with several users and no WATCH_IMPORTS_USER,
  // nothing is imported.
  it('refuses to guess on a multi-user install without a configured user', () => {
    expect(resolveWatchOwner(users, undefined)).toEqual({ kind: 'ambiguous' });
  });

  it('reports an install with no user yet', () => {
    expect(resolveWatchOwner([], undefined)).toEqual({ kind: 'no-user' });
  });
});

describe('isTransientWatchError', () => {
  function withCode(code: string, message = 'boom'): Error {
    return Object.assign(new Error(message), { code });
  }

  it.each([
    'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN', 'EHOSTUNREACH',
    'EBUSY', 'EAGAIN', 'CONNECTION_CLOSED', 'CONNECT_TIMEOUT',
    '08006', '08001', '53300', '57P01', '57P03', '40001', '40P01',
  ])('treats %s as transient (retry on the next poll)', (code) => {
    expect(isTransientWatchError(withCode(code))).toBe(true);
  });

  it('follows the cause chain (drizzle wraps driver errors)', () => {
    const wrapped = new Error('Failed query: insert into ...', { cause: withCode('57P01') });
    expect(isTransientWatchError(wrapped)).toBe(true);
  });

  it.each([
    new Error('invalid French date: "31/02/2026"'),
    new Error('file too large (21000000 bytes, max 20971520)'),
    withCode('23505'),
    withCode('22007'),
    withCode('ENOENT'),
    'a string',
    null,
  ])('treats %j as permanent', (err) => {
    expect(isTransientWatchError(err)).toBe(false);
  });
});
