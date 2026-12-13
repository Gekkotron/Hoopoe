import { z } from 'zod';

// A category's optional emoji (migration 0053). Mirrored by hand in
// frontend/src/lib/emoji.ts so the form can check the value before saving.
//
// "One emoji" means one grapheme cluster (what the user sees as a single
// glyph: ZWJ families, skin tones, flags and keycaps all count as one) that
// is pictographic and shown as an emoji. Plain letters, digits and symbols
// like € are refused, and so are text symbols such as ©, ™ or ↔ unless they
// carry the U+FE0F emoji variation selector (©️).

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
// Extended_Pictographic also covers text symbols (©, ®, ™, ‼, ↔). Keep only
// clusters drawn as emoji: one with an emoji-presentation character (🏠, or a
// skin tone as in ☝🏽) or with the U+FE0F variation selector (❤️, ✈️).
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}|\uFE0F/u;
const FLAG = /^\p{Regional_Indicator}{2}$/u;
const KEYCAP = /^[0-9#*]️?⃣$/u;

export function isSingleEmoji(value: string): boolean {
  if (!value) return false;
  const graphemes = [...segmenter.segment(value)];
  if (graphemes.length !== 1) return false;
  const g = graphemes[0]!.segment;
  return (PICTOGRAPHIC.test(g) && EMOJI_PRESENTATION.test(g)) || FLAG.test(g) || KEYCAP.test(g);
}

// Request field: null or '' clears the emoji, anything else must be one emoji.
export const CategoryEmoji = z
  .string()
  .max(32)
  .nullable()
  .transform((v) => (v == null ? null : v.trim() || null))
  .refine((v) => v === null || isSingleEmoji(v), 'emoji must be a single emoji');
