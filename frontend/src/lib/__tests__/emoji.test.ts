import { describe, it, expect } from 'vitest';
import { isSingleEmoji, normalizeEmoji, CATEGORY_EMOJI_SUGGESTIONS } from '../emoji';

// Mirrors backend/src/domain/categories/__tests__/emoji.test.ts.
describe('isSingleEmoji', () => {
  it.each(['🏠', '🍽️', '👨‍👩‍👧', '🇫🇷', '👍🏽', '1️⃣', '❤️', '☝🏽', '🏳️‍🌈', '©️', '⛹🏽‍♀️', '🛍', '©', '❤'])('accepts %s', (e) => {
    expect(isSingleEmoji(e)).toBe(true);
  });

  it.each(['', 'a', 'ma', '🏠🛒', '€', '1', '★', '©🏽', '↔🏽', '©\uFE0E', '🏠\u200D'])('rejects %j', (e) => {
    expect(isSingleEmoji(e)).toBe(false);
  });

  it('every suggestion is a single emoji, as stored, with no duplicates', () => {
    for (const e of CATEGORY_EMOJI_SUGGESTIONS) expect(normalizeEmoji(e)).toBe(e);
    expect(new Set(CATEGORY_EMOJI_SUGGESTIONS).size).toBe(CATEGORY_EMOJI_SUGGESTIONS.length);
  });
});

describe('normalizeEmoji', () => {
  it.each([
    ['🛍', '🛍️'], ['🗓', '🗓️'], ['🅰', '🅰️'], ['✂', '✂️'], ['☀', '☀️'], ['✔', '✔️'],
    ['❤', '❤️'], ['©', '©️'], ['↔', '↔️'],
  ])('adds U+FE0F to a lone text-default emoji: %s', (input, expected) => {
    expect(normalizeEmoji(input)).toBe(expected);
  });

  it('adds U+FE0F to a text-default part of a ZWJ sequence', () => {
    expect(normalizeEmoji('👨‍❤‍👨')).toBe('👨‍❤️‍👨');
    expect(normalizeEmoji('↔‍🏠')).toBe('↔️‍🏠');
  });

  it.each(['🏠', '❤️', '☝🏽', '🏳️‍🌈', '🇫🇷', '1️⃣'])('keeps %s as it is', (e) => {
    expect(normalizeEmoji(e)).toBe(e);
  });

  it.each(['', 'a', '€', '©🏽', '©\uFE0E'])('returns null for %j', (e) => {
    expect(normalizeEmoji(e)).toBeNull();
  });
});
