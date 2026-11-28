import { describe, expect, it } from 'vitest';
import type { PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { call, check, fold, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import { analyze, nextPage, type Leak } from './analyze';

let nextId = 0;

/** Heads-up hand with the hero on the button; the opponent holds 9c 8c. */
function headsUp(hero: string, actions: PlayerAction[], board = 'As 7h 2d 3s 4c'): HandRecord {
  const hand = table([1000, 1000], { deck: stackedDeck([hero, '9c 8c'], board) });
  play(hand, actions);
  if (!hand.finished) play(hand, [fold]);
  nextId += 1;
  return recordHand(hand, 0, `hand-${String(nextId)}`, nextId);
}

const limpThenFold = (): HandRecord => headsUp('7s 2h', [call, raiseTo(40), fold]);
const openAndWin = (): HandRecord => headsUp('Ah Kd', [raiseTo(30), fold]);
const foldAtOnce = (): HandRecord => headsUp('7s 2h', [fold]);
const callWithWeakPair = (): HandRecord =>
  headsUp('Kh 7d', [call, check, raiseTo(20), call, check, check, check, check], 'Ad 7c 2s 9h 3d');

const leak = (leaks: Leak[], id: string): Leak | undefined => leaks.find((entry) => entry.id === id);

describe('analyze', () => {
  it('returns zeros for no hands', () => {
    const result = analyze([]);
    expect(result).toMatchObject({ hands: 0, netBb: 0, bbPer100: 0, vpip: 0, pfr: 0, decisions: 0, schemaAccuracy: 1 });
    expect(result.margin95).toBeNull();
    expect(result.leaks).toEqual([]);
  });

  it('adds up the result in big blinds', () => {
    const result = analyze([limpThenFold(), openAndWin(), foldAtOnce()]);
    expect(result.hands).toBe(3);
    expect(result.netBb).toBeCloseTo(-1 + 1 - 0.5);
    expect(result.bbPer100).toBeCloseTo((-0.5 / 3) * 100);
    expect(result.margin95).toBeGreaterThan(0);
  });

  it('counts how often the hero enters and raises before the flop', () => {
    const result = analyze([limpThenFold(), openAndWin(), foldAtOnce(), foldAtOnce()]);
    expect(result.vpip).toBeCloseTo(0.5);
    expect(result.pfr).toBeCloseTo(0.25);
  });

  it('splits the numbers by position', () => {
    const result = analyze([limpThenFold(), openAndWin()]);
    expect(result.byPosition).toEqual([{ position: 'sb', hands: 2, vpip: 1, pfr: 0.5, netBb: 0 }]);
  });

  it('names the leak, how often it happened and what those hands cost', () => {
    const result = analyze([limpThenFold(), limpThenFold(), openAndWin()]);
    expect(leak(result.leaks, 'limp')).toMatchObject({ id: 'limp', count: 2, netBb: -2 });
    expect(leak(result.leaks, 'limp')?.handIds).toHaveLength(2);
  });

  it('finds post-flop leaks', () => {
    const result = analyze([callWithWeakPair()]);
    expect(leak(result.leaks, 'callWeakPair')).toMatchObject({ count: 1 });
  });

  it('counts a leak once per hand even when it repeats inside the hand', () => {
    const twice = headsUp('Kh 7d', [call, check, raiseTo(20), call, raiseTo(60), call], 'Ad 7c 2s 9h 3d');
    const result = analyze([twice]);
    expect(leak(result.leaks, 'callWeakPair')).toMatchObject({ count: 2 });
    expect(leak(result.leaks, 'callWeakPair')?.handIds).toHaveLength(1);
  });

  it('puts the most frequent leak first', () => {
    const result = analyze([limpThenFold(), limpThenFold(), callWithWeakPair()]);
    expect(result.leaks[0]?.id).toBe('limp');
  });

  it('reports the share of decisions that followed the schema', () => {
    const result = analyze([openAndWin(), limpThenFold()]);
    expect(result.decisions).toBe(3);
    expect(result.schemaAccuracy).toBeCloseTo(2 / 3);
  });

  it('lists the latest hands first, each with its result and departures from the schema', () => {
    const result = analyze([openAndWin(), callWithWeakPair(), limpThenFold()]);
    expect(result.handsNewestFirst.map((hand) => [hand.handClass, hand.netBb, hand.mistakes])).toEqual([
      ['72o', -1, 1],
      ['K7o', -3, 2],
      ['AKo', 1, 0],
    ]);
    expect(result.handsNewestFirst.every((hand) => hand.position === 'sb')).toBe(true);
  });

  it('lists every saved hand, newest first, so none is out of reach', () => {
    const many = Array.from(Array(35).keys()).map(() => foldAtOnce());
    const result = analyze(many);
    expect(result.handsNewestFirst).toHaveLength(35);
    expect(result.handsNewestFirst[0]?.id).toBe(many.at(-1)?.id);
    expect(new Set(result.handsNewestFirst.map((hand) => hand.id)).size).toBe(35);
  });

  it('pages a long list: thirty at a time, then the rest', () => {
    expect(nextPage(35, 30)).toEqual({ more: 5, left: 5 });
    expect(nextPage(200, 30)).toEqual({ more: 30, left: 170 });
    expect(nextPage(30, 30)).toEqual({ more: 0, left: 0 });
    expect(nextPage(10, 30)).toEqual({ more: 0, left: 0 });
  });

  it('counts the departures of the most expensive hands too', () => {
    const result = analyze([openAndWin(), callWithWeakPair()]);
    expect(result.worstHands[0]).toMatchObject({ handClass: 'K7o', mistakes: 2 });
  });

  it('lists the most expensive hands first', () => {
    const result = analyze([openAndWin(), callWithWeakPair(), limpThenFold()]);
    expect(result.worstHands[0]).toMatchObject({ handClass: 'K7o', netBb: -3 });
    expect(result.worstHands.every((hand) => hand.netBb < 0)).toBe(true);
  });
});
