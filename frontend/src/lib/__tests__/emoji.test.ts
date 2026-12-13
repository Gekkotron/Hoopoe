import { describe, it, expect } from 'vitest';
import { isSingleEmoji, CATEGORY_EMOJI_SUGGESTIONS } from '../emoji';

describe('isSingleEmoji', () => {
  it.each(['🏠', '🍽️', '👨‍👩‍👧', '🇫🇷', '👍🏽', '1️⃣', '❤️', '☝🏽', '🏳️‍🌈', '©️'])('accepts %s', (e) => {
    expect(isSingleEmoji(e)).toBe(true);
  });

  it.each(['', 'a', 'ma', '🏠🛒', '€', '1', '©', '®', '™', '‼', '↔', '☺'])('rejects %j', (e) => {
    expect(isSingleEmoji(e)).toBe(false);
  });

  it('every suggestion is a single emoji, with no duplicates', () => {
    for (const e of CATEGORY_EMOJI_SUGGESTIONS) expect(isSingleEmoji(e)).toBe(true);
    expect(new Set(CATEGORY_EMOJI_SUGGESTIONS).size).toBe(CATEGORY_EMOJI_SUGGESTIONS.length);
  });
});
