import { describe, expect, it } from 'vitest';
import { createRng, parseCards } from './cards';
import { estimateEquity } from './equity';

const run = (hero: string, board: string, villains: string[], opponents: number) =>
  estimateEquity({
    hero: parseCards(hero),
    board: board === '' ? [] : parseCards(board),
    knownOpponents: villains.map(parseCards),
    randomOpponents: opponents,
    iterations: 20000,
    rng: createRng(2026),
  });

describe('estimateEquity', () => {
  it('matches the known number for aces against kings', () => {
    expect(run('As Ad', '', ['Kh Kc'], 0).equity).toBeCloseTo(0.82, 1);
  });

  it('matches the known number for ace-king suited against queens', () => {
    const result = run('Ah Kh', '', ['Qs Qd'], 0);
    expect(result.equity).toBeGreaterThan(0.44);
    expect(result.equity).toBeLessThan(0.48);
  });

  it('matches the known number for aces against one random hand', () => {
    const result = run('As Ad', '', [], 1);
    expect(result.equity).toBeGreaterThan(0.835);
    expect(result.equity).toBeLessThan(0.87);
  });

  it('drops when more opponents stay in', () => {
    expect(run('As Ad', '', [], 4).equity).toBeLessThan(run('As Ad', '', [], 1).equity - 0.2);
  });

  it('returns certainty for an unbeatable hand on a full board', () => {
    const result = run('Ah Kh', 'Qh Jh Th 2c 3d', [], 2);
    expect(result.equity).toBe(1);
    expect(result.win).toBe(1);
  });

  it('counts a shared board as a tie', () => {
    const result = run('2c 3d', 'Ah Kh Qh Jh Th', ['4c 5d'], 0);
    expect(result.tie).toBe(1);
    expect(result.equity).toBe(0.5);
  });

  it('refuses a card used twice', () => {
    expect(() => run('As Ad', 'As 7c 2d', [], 1)).toThrow(/twice/i);
  });

  it('refuses a hand without opponents', () => {
    expect(() => run('As Ad', '', [], 0)).toThrow(/opponent/i);
  });
});
