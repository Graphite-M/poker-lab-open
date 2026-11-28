import { describe, expect, it } from 'vitest';
import { parseCards } from './cards';
import { callPrice, countOuts, ruleOfTwoAndFour } from './odds';

const outs = (hero: string, board: string): number => countOuts(parseCards(hero), parseCards(board));

describe('callPrice', () => {
  it('is the call divided by the pot after the call', () => {
    expect(callPrice(150, 50)).toBeCloseTo(0.25);
  });

  it('is zero when there is nothing to call', () => {
    expect(callPrice(100, 0)).toBe(0);
  });
});

describe('countOuts', () => {
  it('counts nine cards for a flush draw', () => {
    expect(outs('Ah Kh', '7h 2h 9c')).toBe(9);
  });

  it('counts eight cards for an open-ended straight draw', () => {
    expect(outs('9s 8d', '7h 6c 2d')).toBe(8);
  });

  it('counts four cards for an inside straight draw', () => {
    expect(outs('9s 8d', '6h 5c 2d')).toBe(4);
  });

  it('does not double count cards that finish both draws', () => {
    expect(outs('9h 8h', '7h 6h 2c')).toBe(15);
  });

  it('counts nothing without a draw', () => {
    expect(outs('As Kd', '7h 6c 2d')).toBe(0);
  });

  it('ignores cards that only complete a straight on the board', () => {
    expect(outs('As Kd', '5h 6c 7d 8s')).toBe(0);
  });

  it('counts nothing once the hand is already a straight or better', () => {
    expect(outs('9s 8d', '7h 6c 5d')).toBe(0);
  });
});

describe('ruleOfTwoAndFour', () => {
  it('doubles the outs with one card to come', () => {
    expect(ruleOfTwoAndFour(9, 1)).toBe(18);
  });

  it('quadruples the outs with two cards to come', () => {
    expect(ruleOfTwoAndFour(9, 2)).toBe(36);
  });
});
