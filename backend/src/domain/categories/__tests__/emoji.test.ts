import { describe, it, expect } from 'vitest';
import { isSingleEmoji, normalizeEmoji, CategoryEmoji } from '../emoji.js';

describe('isSingleEmoji', () => {
  it.each([
    '🏠', '🛒', '🍽️', '❤️', '👨‍👩‍👧', '🇫🇷', '👍🏽', '1️⃣', '✈️', '☝🏽', '🏳️‍🌈', '©️', '⛹🏽‍♀️',
    // Text-default emoji without U+FE0F: accepted, stored with it (see normalizeEmoji).
    '🛍', '©', '❤',
  ])('accepts %s', (e) => {
    expect(isSingleEmoji(e)).toBe(true);
  });

  it.each([
    '', 'a', 'ab', '1', '#', '🏠🛒', '🏠 ', 'x🏠', '€', '→', '★',
    // A text symbol stays text when a skin tone follows it, or with U+FE0E.
    '©🏽', '↔🏽', '©\uFE0E', '🏠\u200D',
  ])('rejects %j', (e) => {
    expect(isSingleEmoji(e)).toBe(false);
  });
});

describe('normalizeEmoji', () => {
  it.each([
    ['🛍', '🛍️'], ['🗓', '🗓️'], ['🅰', '🅰️'], ['✂', '✂️'], ['☀', '☀️'], ['✔', '✔️'],
    ['❤', '❤️'], ['©', '©️'], ['™', '™️'], ['↔', '↔️'], ['☺', '☺️'],
  ])('adds U+FE0F to a lone text-default emoji: %s', (input, expected) => {
    expect(normalizeEmoji(input)).toBe(expected);
  });

  it('adds U+FE0F to a text-default part of a ZWJ sequence', () => {
    expect(normalizeEmoji('👨‍❤‍👨')).toBe('👨‍❤️‍👨');
    // A text symbol joined to an emoji is drawn as an emoji, never as text.
    expect(normalizeEmoji('↔‍🏠')).toBe('↔️‍🏠');
  });

  it.each(['🏠', '❤️', '©️', '☝🏽', '🏳️‍🌈', '🇫🇷', '1️⃣', '👨‍👩‍👧'])('keeps %s as it is', (e) => {
    expect(normalizeEmoji(e)).toBe(e);
  });

  it.each(['', 'a', '€', '★', '©🏽', '©\uFE0E', '🏠🛒'])('returns null for %j', (e) => {
    expect(normalizeEmoji(e)).toBeNull();
  });
});

describe('CategoryEmoji schema', () => {
  it('trims and keeps a single emoji', () => {
    expect(CategoryEmoji.parse(' 🏠 ')).toBe('🏠');
  });

  it('stores a text-default emoji with U+FE0F', () => {
    expect(CategoryEmoji.parse('🛍')).toBe('🛍️');
    expect(CategoryEmoji.parse(' ✂ ')).toBe('✂️');
  });

  it('turns an empty string into null (clears the emoji)', () => {
    expect(CategoryEmoji.parse('')).toBeNull();
    expect(CategoryEmoji.parse('   ')).toBeNull();
  });

  it('accepts null', () => {
    expect(CategoryEmoji.parse(null)).toBeNull();
  });

  it('rejects text, several emoji and text symbols with a skin tone', () => {
    expect(CategoryEmoji.safeParse('Maison').success).toBe(false);
    expect(CategoryEmoji.safeParse('🏠🛒').success).toBe(false);
    expect(CategoryEmoji.safeParse('©🏽').success).toBe(false);
  });

  it('rejects a value that U+FE0F would push past the 32-character column', () => {
    const chain = Array(12).fill('❤').join('\u200D'); // 23 characters, 35 once normalized
    expect(chain.length).toBeLessThanOrEqual(32);
    expect(CategoryEmoji.safeParse(chain).success).toBe(false);
  });
});
