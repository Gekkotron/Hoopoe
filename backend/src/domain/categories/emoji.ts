import { z } from 'zod';

// A category's optional emoji (migration 0053). Mirrored by hand in
// frontend/src/lib/emoji.ts so the form can check the value before saving.
//
// "One emoji" means one grapheme cluster (what the user sees as a single
// glyph: ZWJ families, skin tones, flags and keycaps all count as one) that
// is pictographic. Plain letters, digits and symbols like € are refused.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

const PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const FLAG = /^\p{Regional_Indicator}{2}$/u;
const KEYCAP = /^[0-9#*]️?⃣$/u;

export function isSingleEmoji(value: string): boolean {
  if (!value) return false;
  const graphemes = [...segmenter.segment(value)];
  if (graphemes.length !== 1) return false;
  const g = graphemes[0]!.segment;
  return PICTOGRAPHIC.test(g) || FLAG.test(g) || KEYCAP.test(g);
}

// Request field: null or '' clears the emoji, anything else must be one emoji.
export const CategoryEmoji = z
  .string()
  .max(32)
  .nullable()
  .transform((v) => (v == null ? null : v.trim() || null))
  .refine((v) => v === null || isSingleEmoji(v), 'emoji must be a single emoji');
