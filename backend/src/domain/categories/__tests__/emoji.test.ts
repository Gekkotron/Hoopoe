import { describe, it, expect } from 'vitest';
import { isSingleEmoji, CategoryEmoji } from '../emoji.js';

describe('isSingleEmoji', () => {
  it.each(['🏠', '🛒', '🍽️', '❤️', '👨‍👩‍👧', '🇫🇷', '👍🏽', '1️⃣', '✈️', '☝🏽', '🏳️‍🌈', '©️'])('accepts %s', (e) => {
    expect(isSingleEmoji(e)).toBe(true);
  });

  it.each(['', 'a', 'ab', '1', '#', '🏠🛒', '🏠 ', 'x🏠', '€', '→', '©', '®', '™', '‼', '↔', '☺'])('rejects %j', (e) => {
    expect(isSingleEmoji(e)).toBe(false);
  });
});

describe('CategoryEmoji schema', () => {
  it('trims and keeps a single emoji', () => {
    expect(CategoryEmoji.parse(' 🏠 ')).toBe('🏠');
  });

  it('turns an empty string into null (clears the emoji)', () => {
    expect(CategoryEmoji.parse('')).toBeNull();
    expect(CategoryEmoji.parse('   ')).toBeNull();
  });

  it('accepts null', () => {
    expect(CategoryEmoji.parse(null)).toBeNull();
  });

  it('rejects text and several emoji', () => {
    expect(CategoryEmoji.safeParse('Maison').success).toBe(false);
    expect(CategoryEmoji.safeParse('🏠🛒').success).toBe(false);
  });
});
