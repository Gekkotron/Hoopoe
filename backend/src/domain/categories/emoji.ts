import { z } from 'zod';

// A category's optional emoji (migration 0053). Mirrored by hand in
// frontend/src/lib/emoji.ts so the form can check the value before saving.
//
// "One emoji" means one grapheme cluster (what the user sees as a single
// glyph: ZWJ families, skin tones, flags and keycaps all count as one) that
// is pictographic and shown as an emoji. Plain letters, digits and symbols
// like € are refused. An emoji that defaults to text (🛍, ✂, ❤, ©) is stored
// with the U+FE0F emoji variation selector (🛍️), so it is drawn as an emoji.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const ZWJ = '\u200D';
const VS16 = '\uFE0F';
const PICTOGRAPHIC = /^\p{Extended_Pictographic}$/u;
const EMOJI = /^\p{Emoji}$/u;
const PRESENTATION = /^\p{Emoji_Presentation}$/u;
const MODIFIER_BASE = /^\p{Emoji_Modifier_Base}$/u;
const MODIFIER = /^\p{Emoji_Modifier}$/u;
const FLAG = /^\p{Regional_Indicator}{2}$/u;
const KEYCAP = /^[0-9#*]️?⃣$/u;

// A lone emoji code point whose default presentation is text (🛍, ✂, ❤, ©):
// sources often drop its U+FE0F. Add it back so it is drawn as an emoji.
function withPresentation(part: string): string {
  const cps = [...part];
  if (cps.length !== 1) return part;
  const cp = cps[0]!;
  return PICTOGRAPHIC.test(cp) && EMOJI.test(cp) && !PRESENTATION.test(cp) ? part + VS16 : part;
}

// Presentation is decided by the part's first code point: an emoji-presentation
// character (🏠), one followed by U+FE0F (❤️), or a modifier base followed by
// a skin tone (☝🏽). A skin tone after a text symbol (©🏽) leaves it text.
function shownAsEmoji(part: string): boolean {
  const [base, next] = [...part];
  if (base === undefined || !PICTOGRAPHIC.test(base)) return false;
  return PRESENTATION.test(base) || next === VS16 || (next !== undefined && MODIFIER_BASE.test(base) && MODIFIER.test(next));
}

// The value as stored (with U+FE0F added where it was missing), or null when
// it is not a single emoji. Each part of a ZWJ sequence is checked on its own.
export function normalizeEmoji(value: string): string | null {
  if (!value) return null;
  const graphemes = [...segmenter.segment(value)];
  if (graphemes.length !== 1) return null;
  const g = graphemes[0]!.segment;
  if (FLAG.test(g) || KEYCAP.test(g)) return g;
  const parts = g.split(ZWJ).map(withPresentation);
  return parts.every(shownAsEmoji) ? parts.join(ZWJ) : null;
}

export function isSingleEmoji(value: string): boolean {
  return normalizeEmoji(value) !== null;
}

// Request field: null or '' clears the emoji, anything else must be one emoji
// (stored normalized, see normalizeEmoji).
export const CategoryEmoji = z
  .string()
  .max(32)
  .nullable()
  .transform((v) => (v == null ? null : v.trim() || null))
  .refine((v) => v === null || isSingleEmoji(v), 'emoji must be a single emoji')
  .transform((v) => (v === null ? null : normalizeEmoji(v)))
  // Adding U+FE0F makes the value longer: keep it within varchar(32).
  .refine((v) => v === null || v.length <= 32, 'emoji must be a single emoji');
