import { describe, expect, it } from 'vitest';
import { positionGroup } from './positions';

const groups = (players: number): string[] =>
  Array.from(Array(players).keys()).map((offset) => positionGroup(offset, players));

describe('positionGroup', () => {
  it('names the six-handed seats starting from the button', () => {
    expect(groups(6)).toEqual(['late', 'sb', 'bb', 'early', 'middle', 'late']);
  });

  it('keeps extra seats early at a full table', () => {
    expect(groups(9)).toEqual(['late', 'sb', 'bb', 'early', 'early', 'early', 'early', 'middle', 'late']);
  });

  it('puts the button in the small blind heads-up', () => {
    expect(groups(2)).toEqual(['sb', 'bb']);
  });

  it('has no early seat three-handed', () => {
    expect(groups(3)).toEqual(['late', 'sb', 'bb']);
  });

  it('refuses a seat outside the table', () => {
    expect(() => positionGroup(6, 6)).toThrow();
    expect(() => positionGroup(0, 1)).toThrow();
  });
});
