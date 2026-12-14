// The full emoji list behind the category emoji picker, built from the
// emojibase-data dataset (MIT). The English and French files are loaded on
// demand (separate chunks, about 90 kB gzipped each) the first time a picker
// opens, so the main bundle does not carry them.
//
// Labels come from the UI language; search covers both languages, so "water"
// and "eau" both find 💧 whatever the UI language is.

import { isSingleEmoji } from './emoji';
import { searchWords } from './categories';

// The fields of an emojibase "compact" entry that the catalog reads.
export interface RawEmoji {
  hexcode: string;
  unicode: string;
  label: string;
  tags?: string[];
  group?: number;
  order?: number;
}

// emojibase group numbers, in display order. Group 2 ("component": skin-tone
// and hair modifiers) is left out: those are not emoji on their own.
export const EMOJI_GROUPS = [
  { key: 'smileys', id: 0, icon: '😀' },
  { key: 'people', id: 1, icon: '👋' },
  { key: 'nature', id: 3, icon: '🐻' },
  { key: 'food', id: 4, icon: '🍔' },
  { key: 'travel', id: 5, icon: '✈️' },
  { key: 'activities', id: 6, icon: '⚽' },
  { key: 'objects', id: 7, icon: '💡' },
  { key: 'symbols', id: 8, icon: '🔣' },
  { key: 'flags', id: 9, icon: '🏁' },
] as const;

export type EmojiGroupKey = (typeof EMOJI_GROUPS)[number]['key'];

export interface EmojiEntry {
  emoji: string;
  label: string;
  group: EmojiGroupKey;
  // Folded words of the labels and keywords in both languages.
  words: string[];
}

// Budget words the dataset does not tie to the emoji, in both languages.
const EXTRA_KEYWORDS: Record<string, string[]> = {
  '💼': ['work', 'job', 'salary', 'travail', 'emploi', 'salaire'],
};

const GROUP_BY_ID = new Map<number, EmojiGroupKey>(EMOJI_GROUPS.map((g) => [g.id, g.key]));
const GROUP_RANK = new Map<EmojiGroupKey, number>(EMOJI_GROUPS.map((g, i) => [g.key, i]));

// `primary` gives the order and the labels; `secondary` (the other language)
// only adds search words. Entries are matched by hexcode.
export function buildEmojiCatalog(primary: RawEmoji[], secondary: RawEmoji[] = []): EmojiEntry[] {
  const other = new Map(secondary.map((e) => [e.hexcode, e]));
  const entries: (EmojiEntry & { rank: number; order: number })[] = [];
  for (const e of primary) {
    const group = e.group === undefined ? undefined : GROUP_BY_ID.get(e.group);
    if (!group || !isSingleEmoji(e.unicode)) continue;
    const o = other.get(e.hexcode);
    const text = [
      e.label, ...(e.tags ?? []),
      o?.label ?? '', ...(o?.tags ?? []),
      ...(EXTRA_KEYWORDS[e.unicode] ?? []),
    ];
    entries.push({
      emoji: e.unicode,
      label: e.label,
      group,
      words: [...new Set(text.flatMap(searchWords))],
      rank: GROUP_RANK.get(group)!,
      order: e.order ?? 0,
    });
  }
  entries.sort((a, b) => a.rank - b.rank || a.order - b.order);
  return entries.map(({ emoji, label, group, words }) => ({ emoji, label, group, words }));
}

// Every word typed must start a word of the emoji's labels or keywords, case
// and accents ignored (same rule as the category search). A blank query
// matches nothing: the picker then shows the selected group instead.
export function searchEmojiCatalog(catalog: readonly EmojiEntry[], query: string): EmojiEntry[] {
  const wanted = searchWords(query);
  if (wanted.length === 0) return [];
  return catalog.filter((e) => wanted.every((w) => e.words.some((h) => h.startsWith(w))));
}

export type EmojiLanguage = 'en' | 'fr';

const cache = new Map<EmojiLanguage, Promise<EmojiEntry[]>>();

export function loadEmojiCatalog(lang: EmojiLanguage): Promise<EmojiEntry[]> {
  let pending = cache.get(lang);
  if (!pending) {
    pending = Promise.all([
      import('emojibase-data/en/compact.json'),
      import('emojibase-data/fr/compact.json'),
    ]).then(([en, fr]) => {
      const [main, other] = lang === 'fr' ? [fr.default, en.default] : [en.default, fr.default];
      return buildEmojiCatalog(main as RawEmoji[], other as RawEmoji[]);
    });
    // A failed load (offline, say) is not cached, so the next open retries.
    pending.catch(() => cache.delete(lang));
    cache.set(lang, pending);
  }
  return pending;
}
