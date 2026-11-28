import { describe, expect, it } from 'vitest';
import { createRng, formatCard, fullDeck, parseCard, parseCards, rankOf, shuffle, suitOf } from './cards';

describe('cards', () => {
  it('round-trips every card through text', () => {
    for (const card of fullDeck()) {
      expect(parseCard(formatCard(card))).toBe(card);
    }
  });

  it('reads rank and suit from text', () => {
    const card = parseCard('Ah');
    expect(rankOf(card)).toBe(12);
    expect(suitOf(card)).toBe(1);
  });

  it('rejects text that is not a card', () => {
    expect(() => parseCard('1x')).toThrow(/card/i);
    expect(() => parseCard('A')).toThrow(/card/i);
  });

  it('parses a space separated list', () => {
    expect(parseCards('Ah Kd 7c').map(formatCard)).toEqual(['Ah', 'Kd', '7c']);
  });

  it('builds a deck of 52 distinct cards', () => {
    expect(new Set(fullDeck()).size).toBe(52);
  });

  it('gives the same sequence for the same seed', () => {
    const first = createRng(42);
    const second = createRng(42);
    const a = [first(), first(), first()];
    const b = [second(), second(), second()];
    expect(a).toEqual(b);
    expect(a.every((value) => value >= 0 && value < 1)).toBe(true);
  });

  it('shuffles without losing or duplicating cards', () => {
    const shuffled = shuffle(fullDeck(), createRng(7));
    expect(new Set(shuffled).size).toBe(52);
    expect(shuffled).not.toEqual(fullDeck());
  });
});
