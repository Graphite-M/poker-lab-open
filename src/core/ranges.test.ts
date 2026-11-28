import { describe, expect, it } from 'vitest';
import { createRng, parseCards, type Card } from './cards';
import { COMBOS_IN_DECK, anyTwoCards, bettingPart, equityAgainstRanges, rangeOfClasses, rangeShare } from './ranges';

const two = (text: string): [Card, Card] => {
  const [first, second] = parseCards(text);
  if (first === undefined || second === undefined) throw new Error('two cards needed');
  return [first, second];
};

describe('ranges', () => {
  it('counts the combinations of each starting-hand class', () => {
    expect(rangeOfClasses(['AA'])).toHaveLength(6);
    expect(rangeOfClasses(['AKs'])).toHaveLength(4);
    expect(rangeOfClasses(['AKo'])).toHaveLength(12);
    expect(anyTwoCards()).toHaveLength(COMBOS_IN_DECK);
    expect(rangeShare(rangeOfClasses(['AA', 'KK']))).toBeCloseTo(12 / 1326, 6);
    expect(() => rangeOfClasses(['KA'])).toThrow();
  });

  it('keeps made hands and draws of a betting range in full and bluffs at their weight', () => {
    const board = parseCards('Kh 7c 2d');
    const range = rangeOfClasses(['KQs', 'QJs', '99', '76s']);
    const bets = bettingPart(range, board, { bluffWeight: 0.1, raise: false });
    const weightOf = (text: string): number | undefined => {
      const [first, second] = two(text);
      return bets.find((hand) => hand.cards.includes(first) && hand.cards.includes(second))?.weight;
    };
    expect(weightOf('Ks Qs')).toBe(1); // top pair
    expect(weightOf('9s 9h')).toBe(1); // a weak pair bets
    expect(weightOf('7s 6s')).toBe(1); // a weak pair of sevens
    expect(weightOf('Qs Js')).toBe(0.1); // nothing: a bluff
    expect(weightOf('Kh Qh')).toBeUndefined(); // uses a board card
    const raises = bettingPart(range, board, { bluffWeight: 0.1, raise: true });
    expect(raises.find((hand) => hand.cards.includes(two('9s 9h')[0]))?.weight).toBe(0.05);
  });

  it('measures the chance to win against a range, the same way every time for the same seed', () => {
    const request = { hero: two('As Ad'), board: [], opponents: [rangeOfClasses(['KK'])], iterations: 4000 };
    const equity = equityAgainstRanges({ ...request, rng: createRng(7) });
    expect(equity).toBeGreaterThan(0.78);
    expect(equity).toBeLessThan(0.86);
    expect(equityAgainstRanges({ ...request, rng: createRng(7) })).toBe(equity);
  });

  it('is low against a strong range and higher against random cards', () => {
    const hero = two('8d 3c');
    const strong = equityAgainstRanges({ hero, board: [], opponents: [rangeOfClasses(['AA', 'KK', 'QQ', 'AKs', 'AKo'])], iterations: 3000, rng: createRng(1) });
    const random = equityAgainstRanges({ hero, board: [], opponents: [anyTwoCards()], iterations: 3000, rng: createRng(1) });
    expect(strong).not.toBeNull();
    expect(random).not.toBeNull();
    expect(strong ?? 1).toBeLessThan(0.25);
    expect(random ?? 0).toBeGreaterThan(0.3);
  });

  it('returns null when no hand of a range fits the known cards', () => {
    const board = parseCards('As Ah Kd');
    expect(equityAgainstRanges({ hero: two('Ac Ad'), board, opponents: [rangeOfClasses(['AA'])], iterations: 100, rng: createRng(1) })).toBeNull();
  });
});
