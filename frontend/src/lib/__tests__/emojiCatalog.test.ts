import { describe, it, expect } from 'vitest';
import en from 'emojibase-data/en/compact.json';
import fr from 'emojibase-data/fr/compact.json';
import {
  buildEmojiCatalog, searchEmojiCatalog, loadEmojiCatalog, EMOJI_GROUPS, type RawEmoji,
} from '../emojiCatalog';
import { normalizeEmoji } from '../emoji';

const enCatalog = buildEmojiCatalog(en as RawEmoji[], fr as RawEmoji[]);
const frCatalog = buildEmojiCatalog(fr as RawEmoji[], en as RawEmoji[]);
const emojis = (q: string, catalog = enCatalog) => searchEmojiCatalog(catalog, q).map((e) => e.emoji);

describe('buildEmojiCatalog', () => {
  it('lists the full emoji set, each one a single emoji the API stores as it is', () => {
    expect(enCatalog.length).toBeGreaterThan(1800);
    for (const e of enCatalog) expect(normalizeEmoji(e.emoji), e.emoji).toBe(e.emoji);
    expect(new Set(enCatalog.map((e) => e.emoji)).size).toBe(enCatalog.length);
  });

  it('leaves out skin-tone components and lone regional indicators', () => {
    const all = enCatalog.map((e) => e.emoji);
    expect(all).not.toContain('🏽');
    expect(all).not.toContain('🇦');
    expect(all).toContain('🇫🇷');
  });

  it('puts every entry in one of the browsable groups, in group order', () => {
    const keys = EMOJI_GROUPS.map((g) => g.key);
    const seen = enCatalog.map((e) => keys.indexOf(e.group));
    expect(seen.every((i) => i >= 0)).toBe(true);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
    expect(new Set(enCatalog.map((e) => e.group)).size).toBe(EMOJI_GROUPS.length);
  });

  it('labels each emoji in the primary language', () => {
    expect(enCatalog.find((e) => e.emoji === '💧')?.label).toBe('droplet');
    expect(frCatalog.find((e) => e.emoji === '💧')?.label).toBe('goutte d’eau');
  });
});

describe('searchEmojiCatalog', () => {
  it('finds emoji by English name or keyword', () => {
    expect(emojis('water')).toContain('💧');
    expect(emojis('elec')).toEqual(expect.arrayContaining(['⚡', '🔌']));
    expect(emojis('bar')).toEqual(expect.arrayContaining(['🍺', '🍸']));
    expect(emojis('work')).toEqual(expect.arrayContaining(['💼', '👷']));
  });

  it('also finds them by French words, ignoring case and accents', () => {
    expect(emojis('eau')).toContain('💧');
    expect(emojis('ELECTRICITE')).toContain('⚡');
    expect(emojis('bière', frCatalog)).toContain('🍺');
    expect(emojis('travail', frCatalog)).toContain('💼');
  });

  it('needs every typed word to start a word of the emoji', () => {
    expect(emojis('beer mug')).toContain('🍺');
    expect(emojis('beer car')).not.toContain('🍺');
    expect(emojis('ater')).not.toContain('💧');
  });

  it('returns nothing for a blank query', () => {
    expect(searchEmojiCatalog(enCatalog, '  ')).toEqual([]);
  });
});

describe('loadEmojiCatalog', () => {
  it('loads the catalog for the UI language, once', async () => {
    const a = loadEmojiCatalog('fr');
    expect(loadEmojiCatalog('fr')).toBe(a);
    expect((await a).find((e) => e.emoji === '💧')?.label).toBe('goutte d’eau');
    expect((await loadEmojiCatalog('en')).find((e) => e.emoji === '💧')?.label).toBe('droplet');
  });
});
