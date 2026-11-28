import { describe, expect, it } from 'vitest';
import { parseCards } from './cards';
import { HandCategory, categoryOf, evaluate } from './evaluate';

const score = (text: string): number => evaluate(parseCards(text));
const category = (text: string): HandCategory => categoryOf(score(text));

describe('evaluate', () => {
  it('names every category', () => {
    expect(category('Ah Kh Qh Jh Th')).toBe(HandCategory.StraightFlush);
    expect(category('9c 9d 9h 9s 2d')).toBe(HandCategory.Quads);
    expect(category('9c 9d 9h 2s 2d')).toBe(HandCategory.FullHouse);
    expect(category('Ah 9h 7h 4h 2h')).toBe(HandCategory.Flush);
    expect(category('9c 8d 7h 6s 5d')).toBe(HandCategory.Straight);
    expect(category('9c 9d 9h 6s 5d')).toBe(HandCategory.Trips);
    expect(category('9c 9d 6h 6s 5d')).toBe(HandCategory.TwoPair);
    expect(category('9c 9d 7h 6s 5d')).toBe(HandCategory.Pair);
    expect(category('Kc 9d 7h 6s 5d')).toBe(HandCategory.HighCard);
  });

  it('ranks categories in poker order', () => {
    const ladder = [
      'Kc 9d 7h 6s 5d',
      '9c 9d 7h 6s 5d',
      '9c 9d 6h 6s 5d',
      '9c 9d 9h 6s 5d',
      '9c 8d 7h 6s 5d',
      'Ah 9h 7h 4h 2h',
      '9c 9d 9h 2s 2d',
      '9c 9d 9h 9s 2d',
      '6h 5h 4h 3h 2h',
    ].map(score);
    const sorted = [...ladder].sort((a, b) => a - b);
    expect(ladder).toEqual(sorted);
    expect(new Set(ladder).size).toBe(ladder.length);
  });

  it('treats the ace as low in a five-high straight', () => {
    expect(category('Ac 2d 3h 4s 5d')).toBe(HandCategory.Straight);
    expect(score('Ac 2d 3h 4s 5d')).toBeLessThan(score('2c 3d 4h 5s 6d'));
  });

  it('finds a five-high straight flush', () => {
    expect(category('Ah 2h 3h 4h 5h Kd Kc')).toBe(HandCategory.StraightFlush);
  });

  it('does not wrap straights around the ace', () => {
    expect(category('Qc Kd Ah 2s 3d')).toBe(HandCategory.HighCard);
  });

  it('breaks ties between equal pairs with the kicker', () => {
    expect(score('Ac Ad Kh 6s 5d')).toBeGreaterThan(score('Ah As Qh 6c 5c'));
  });

  it('gives equal scores to hands that differ only in suits', () => {
    expect(score('Ac Kd Qh 6s 5d')).toBe(score('Ah Ks Qd 6c 5c'));
  });

  it('picks the best five out of seven', () => {
    expect(category('9c 9d 9h 5s 5d 5c Ah')).toBe(HandCategory.FullHouse);
    expect(score('9c 9d 9h 5s 5d 5c Ah')).toBe(score('9c 9d 9h 5s 5d'));
    expect(score('Ac Ad Kh Ks Qd Qc 2h')).toBe(score('Ac Ad Kh Ks Qd'));
    expect(category('Ah Kh Qh 7h 2h 2d 2c')).toBe(HandCategory.Flush);
  });

  it('prefers the higher flush cards when six are suited', () => {
    expect(score('Ah Kh Qh 7h 3h 2h 9c')).toBe(score('Ah Kh Qh 7h 3h'));
  });

  it('lets a flush beat a straight on the same seven cards', () => {
    expect(category('Ah 9h 8h 7h 2h 6d 5c')).toBe(HandCategory.Flush);
  });

  it('refuses fewer than five cards', () => {
    expect(() => evaluate(parseCards('Ah Kh Qh Jh'))).toThrow();
  });
});
