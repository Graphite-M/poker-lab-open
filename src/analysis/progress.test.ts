import { describe, expect, it } from 'vitest';
import { recordHand, type HandRecord } from '../game/record';
import { call, fold, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import { parsePracticeLog } from '../storage/practiceLog';
import { MIN_HANDS_PER_PERIOD, compareHands, comparePractice, ownHands, sinceLastPlan, type PracticeEntry } from './progress';

/** Heads-up hand with the hero on the button: a limp that is then folded to a raise (the "limp" mistake), or a plain fold. */
function handAt(kind: 'limp' | 'fold', id: string, playedAt: number): HandRecord {
  const hand = table([1000, 1000], { deck: stackedDeck(['7s 2h', '9c 8c'], 'As 7h 2d 3s 4c') });
  play(hand, kind === 'limp' ? [call, raiseTo(40), fold] : [fold]);
  return recordHand(hand, 0, id, playedAt);
}

/** `limps` hands that limp, then `folds` that fold, one per time step from `from`. */
function sequence(from: number, limps: number, folds: number, prefix = 'own'): HandRecord[] {
  return [
    ...Array.from({ length: limps }, (_, index) => handAt('limp', `${prefix}-${String(from + index)}`, from + index)),
    ...Array.from({ length: folds }, (_, index) => handAt('fold', `${prefix}-${String(from + limps + index)}`, from + limps + index)),
  ];
}

describe('hands: earlier against latest', () => {
  it('says how many more hands are needed, and leaves the demo hands out', () => {
    const demo = sequence(0, 20, 0, 'demo');
    const few = compareHands([...sequence(100, 5, 4), ...demo]);
    expect(few).toEqual({ status: 'needMore', have: 9, more: 2 * MIN_HANDS_PER_PERIOD - 9 });
    expect(ownHands(demo)).toEqual([]);
    expect(compareHands(demo)).toEqual({ status: 'needMore', have: 0, more: 2 * MIN_HANDS_PER_PERIOD });
  });

  it('counts how often a mistake happened per ten hands in each half', () => {
    // 12 earlier hands that all limp, then 12 latest hands of which 3 limp.
    const own = [...sequence(100, 12, 0), ...sequence(200, 3, 9)];
    const result = compareHands([...own, ...sequence(0, 24, 0, 'demo')]);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result).toMatchObject({ earlierHands: 12, latestHands: 12 });
    const limp = result.leaks.find((trend) => trend.id === 'limp');
    expect(limp?.before).toBeCloseTo(10);
    expect(limp?.after).toBeCloseTo(2.5);
  });
});

describe('Practice over time', () => {
  const answer = (at: number, correct: boolean, bucket = 'facingRaise:bb'): PracticeEntry => ({ at, drill: 'preflop', bucket, correct });

  it('asks for more answers on one topic when none has enough', () => {
    expect(comparePractice([])).toEqual({ status: 'needMore', more: 6 });
    expect(comparePractice([answer(1, true), answer(2, false), answer(3, true)])).toEqual({ status: 'needMore', more: 3 });
  });

  it('compares the earlier half of a topic with its latest half, in time order', () => {
    const log = [answer(6, true), answer(5, true), answer(4, true), answer(1, false), answer(2, false), answer(3, true), answer(7, true, 'unopened:late')];
    const result = comparePractice(log);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.topics).toHaveLength(1);
    expect(result.topics[0]).toMatchObject({ drill: 'preflop', bucket: 'facingRaise:bb', earlier: { answered: 3, correct: 1 }, latest: { answered: 3, correct: 3 } });
  });

  it('reads only well-formed rows of the stored log', () => {
    const stored = [{ at: 1, drill: 'preflop', bucket: 'x', correct: true }, { at: 'now', drill: 'preflop', bucket: 'x', correct: true }, { at: 2, drill: 'poker', bucket: 'x', correct: true }, null, 'row'];
    expect(parsePracticeLog(stored)).toEqual([{ at: 1, drill: 'preflop', bucket: 'x', correct: true }]);
    expect(parsePracticeLog({})).toEqual([]);
  });
});

describe('since the last study plan', () => {
  const before = sequence(100, 8, 4);
  const planAt = 1000;

  it('is absent without a plan', () => {
    expect(sinceLastPlan(before, [], null)).toBeNull();
  });

  it('needs hands from before the plan to compare with', () => {
    const result = sinceLastPlan([...sequence(100, 2, 2), ...sequence(2000, 5, 10)], [], planAt);
    expect(result?.hands).toEqual({ status: 'noBaseline', beforeHands: 4, needed: MIN_HANDS_PER_PERIOD });
  });

  it('says how many more hands are needed after the plan', () => {
    const result = sinceLastPlan([...before, ...sequence(2000, 2, 3)], [], planAt);
    expect(result?.hands).toEqual({ status: 'needMore', sinceHands: 5, more: MIN_HANDS_PER_PERIOD - 5 });
  });

  it('compares the top mistakes before and since, and counts the Practice answers after the plan', () => {
    const log: PracticeEntry[] = [
      { at: 500, drill: 'preflop', bucket: 'x', correct: false },
      { at: 1500, drill: 'preflop', bucket: 'x', correct: true },
      { at: 1600, drill: 'preflop', bucket: 'x', correct: false },
    ];
    const result = sinceLastPlan([...before, ...sequence(2000, 1, 11)], log, planAt);
    expect(result?.practice).toEqual({ answered: 2, correct: 1 });
    expect(result?.hands.status).toBe('ready');
    if (result?.hands.status !== 'ready') return;
    const limp = result.hands.leaks.find((trend) => trend.id === 'limp');
    expect(result.hands.sinceHands).toBe(12);
    expect(limp?.before).toBeCloseTo((8 / 12) * 10);
    expect(limp?.after).toBeCloseTo((1 / 12) * 10);
  });
});
