import { describe, expect, it } from 'vitest';
import { runArena, type ArenaSeat } from './arena';
import { BOTS } from './bots';

const TABLE: ArenaSeat[] = [
  { name: 'Schema', bot: BOTS.schema },
  { name: 'Station A', bot: BOTS.station },
  { name: 'Station B', bot: BOTS.station },
  { name: 'Rock', bot: BOTS.rock },
  { name: 'Maniac', bot: BOTS.maniac },
  { name: 'Solid', bot: BOTS.solid },
];

const byName = (standings: ReturnType<typeof runArena>, name: string) => {
  const found = standings.find((standing) => standing.name === name);
  if (found === undefined) throw new Error(`No standing for ${name}`);
  return found;
};

describe('runArena', () => {
  const standings = runArena(TABLE, { hands: 600, seed: 3 });

  it('plays every hand with every seat', () => {
    expect(standings).toHaveLength(6);
    expect(standings.every((standing) => standing.hands === 600)).toBe(true);
  });

  it('is zero-sum because there is no rake', () => {
    const total = standings.reduce((sum, standing) => sum + standing.bbPer100, 0);
    expect(total).toBeCloseTo(0, 6);
  });

  it('repeats exactly for the same seed', () => {
    expect(runArena(TABLE, { hands: 600, seed: 3 })).toEqual(standings);
  });

  it('changes with the seed', () => {
    expect(runArena(TABLE, { hands: 600, seed: 4 })).not.toEqual(standings);
  });

  it('shows the calling station entering far more pots than the rock', () => {
    expect(byName(standings, 'Station A').vpip).toBeGreaterThan(byName(standings, 'Rock').vpip + 0.2);
  });

  it('shows the maniac raising before the flop more often than the station', () => {
    expect(byName(standings, 'Maniac').pfr).toBeGreaterThan(byName(standings, 'Station A').pfr + 0.1);
  });

  it('reports a margin of error for every result', () => {
    expect(standings.every((standing) => standing.margin95 > 0)).toBe(true);
  });

  it('refuses a table with one seat', () => {
    expect(() => runArena(TABLE.slice(0, 1), { hands: 10, seed: 1 })).toThrow();
  });
});

// These play thousands of hands; on a busy machine that takes longer than the default five seconds.
describe('the schema as a strategy', { timeout: 60_000 }, () => {
  const stations = [1, 2, 3, 4, 5].map((index) => ({ name: `Station ${String(index)}`, bot: BOTS.station }));

  it('wins against a table of calling stations by more than the margin of error', () => {
    const [schema] = runArena([{ name: 'Schema', bot: BOTS.schema }, ...stations], { hands: 6000, seed: 11 });
    expect(schema?.bbPer100).toBeGreaterThan(schema?.margin95 ?? Infinity);
  });

  it('is not matched by one more calling station in the same seat', () => {
    const [extra] = runArena([{ name: 'Station 0', bot: BOTS.station }, ...stations], { hands: 6000, seed: 11 });
    expect(extra?.bbPer100).toBeLessThan(extra?.margin95 ?? -Infinity);
  });
});
