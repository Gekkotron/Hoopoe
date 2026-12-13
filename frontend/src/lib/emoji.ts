// Mirror of backend/src/domain/categories/emoji.ts, kept in sync by hand so
// the category form can refuse a value before the API does.
//
// "One emoji" means one grapheme cluster (ZWJ families, skin tones, flags and
// keycaps count as one) that is pictographic and shown as an emoji. Letters,
// digits and symbols like € are refused, and so are text symbols such as ©,
// ™ or ↔ unless they carry the U+FE0F emoji variation selector (©️).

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

// Quick picks offered in the category emoji picker: the usual household
// budget areas. Any other emoji can still be typed or pasted.
export const CATEGORY_EMOJI_SUGGESTIONS: readonly string[] = [
  '🏠', '💡', '🔧', '🛒', '🍽️', '☕', '🚗', '⛽', '🚆', '✈️',
  '🏥', '💊', '👕', '💇', '🎓', '👶', '🐾', '🎁', '🎬', '🎮',
  '📚', '⚽', '🏖️', '📱', '💻', '📺', '🧾', '🏦', '💳', '💰',
  '💼', '📈', '🔁', '🛡️', '❤️', '🎉',
];
