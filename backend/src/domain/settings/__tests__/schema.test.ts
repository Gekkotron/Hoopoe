import { describe, it, expect } from 'vitest';
import { SettingsSchema, mergeSettings, normalizeBankSyncPatch } from '../schema.js';

describe('settings — language', () => {
  it('accepts en, fr and null', () => {
    expect(SettingsSchema.safeParse({ language: 'en' }).success).toBe(true);
    expect(SettingsSchema.safeParse({ language: 'fr' }).success).toBe(true);
    expect(SettingsSchema.safeParse({ language: null }).success).toBe(true);
  });

  it('rejects unsupported languages', () => {
    expect(SettingsSchema.safeParse({ language: 'de' }).success).toBe(false);
    expect(SettingsSchema.safeParse({ language: 'fr-FR' }).success).toBe(false);
  });

  it('defaults to null and keeps a stored value', () => {
    expect(mergeSettings({}).language).toBeNull();
    expect(mergeSettings({ language: 'fr' }).language).toBe('fr');
    expect(mergeSettings({ language: 'xx' }).language).toBeNull();
  });
});

describe('settings — displayCurrency', () => {
  it('accepts a 3-letter uppercase code', () => {
    const parsed = SettingsSchema.safeParse({ displayCurrency: 'EUR' });
    expect(parsed.success).toBe(true);
  });

  it('accepts null (per-currency mode)', () => {
    const parsed = SettingsSchema.safeParse({ displayCurrency: null });
    expect(parsed.success).toBe(true);
  });

  it('rejects lowercase and non-3-letter codes', () => {
    expect(SettingsSchema.safeParse({ displayCurrency: 'eur' }).success).toBe(false);
    expect(SettingsSchema.safeParse({ displayCurrency: 'EU' }).success).toBe(false);
    expect(SettingsSchema.safeParse({ displayCurrency: 'EUROS' }).success).toBe(false);
  });

  it('defaults to null when absent from stored JSONB', () => {
    const merged = mergeSettings({});
    expect(merged.displayCurrency).toBeNull();
  });
});

describe('settings — bankSyncHours', () => {
  it('defaults to a single 02:00 sync', () => {
    expect(mergeSettings({}).bankSyncHours).toEqual([2]);
  });

  it('accepts 1 to 4 hours, deduplicated and sorted', () => {
    const parsed = SettingsSchema.safeParse({ bankSyncHours: [14, 2, 14] });
    expect(parsed.success && parsed.data.bankSyncHours).toEqual([2, 14]);
    expect(SettingsSchema.safeParse({ bankSyncHours: [0, 6, 12, 18] }).success).toBe(true);
  });

  it('rejects an empty list, more than 4 hours, and out-of-range hours', () => {
    expect(SettingsSchema.safeParse({ bankSyncHours: [] }).success).toBe(false);
    expect(SettingsSchema.safeParse({ bankSyncHours: [0, 5, 10, 15, 20] }).success).toBe(false);
    expect(SettingsSchema.safeParse({ bankSyncHours: [24] }).success).toBe(false);
    expect(SettingsSchema.safeParse({ bankSyncHours: [1.5] }).success).toBe(false);
  });

  it('reads a stored legacy single hour as a one-hour list', () => {
    const merged = mergeSettings({ bankSyncHour: 7 });
    expect(merged.bankSyncHours).toEqual([7]);
    expect(merged).not.toHaveProperty('bankSyncHour');
  });

  it('prefers the list over a stale legacy hour', () => {
    expect(mergeSettings({ bankSyncHour: 7, bankSyncHours: [3, 15] }).bankSyncHours).toEqual([3, 15]);
  });

  it('a legacy single-hour patch replaces the list', () => {
    expect(mergeSettings({ bankSyncHours: [3, 15] }, { bankSyncHour: 9 }).bankSyncHours).toEqual([9]);
  });

  it('normalizes a legacy patch for storage', () => {
    expect(normalizeBankSyncPatch({ bankSyncHour: 9, backupHour: 4 })).toEqual({
      bankSyncHours: [9],
      backupHour: 4,
    });
    expect(normalizeBankSyncPatch({ bankSyncHours: [1, 2] })).toEqual({ bankSyncHours: [1, 2] });
  });
});
