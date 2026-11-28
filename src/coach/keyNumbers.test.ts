import { describe, expect, it } from 'vitest';
import { syntheticDemoHistory } from '../analysis/demoHistory';
import { readHandFile } from '../analysis/importHands';
import { createRng } from '../core/cards';
import { playOut } from '../game/arena';
import { BOTS, type Bot } from '../game/bots';
import { Hand, type PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { stackedDeck } from '../game/testSupport';
import { buildHandFacts, type DecisionFact } from './facts';
import { keyNumbers, lessonFor, offlineCoachText } from './wording';

const continues = (action: string): boolean => action === 'call' || action === 'bet' || action === 'raise';

/** The big blind (seat 2) calls a raise from `raiser` with `hole`, then everyone checks to the end. */
function bigBlindCalls(hole: string, raiser: number): HandRecord {
  const holes = ['2c 3d', '4c 5d', hole, '6c 4h', 'Kh Qh', 'Js Th'];
  const hand = new Hand({
    seats: holes.map((_, index) => ({ name: `P${String(index)}`, stack: 1000 })),
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    rng: createRng(1),
    deck: stackedDeck(holes, 'Ks 7h 2d 3s 8s'),
  });
  for (const seat of [3, 4, 5, 0, 1]) hand.act(seat === raiser ? { type: 'raise', to: 30 } : { type: 'fold' });
  hand.act({ type: 'call' });
  while (!hand.finished) hand.act(hand.legal().canCheck ? { type: 'check' } : { type: 'fold' });
  return recordHand(hand, 2, `bb-${hole}`, 0);
}

/** The card never shows a pair of numbers on the other side of the call price from the plan. */
function expectConsistent(fact: DecisionFact): void {
  const view = keyNumbers(fact, 'table');
  const price = view.numbers.find((number) => number.kind === 'price')?.pct ?? null;
  const planContinues = continues(fact.plan);
  for (const number of view.numbers) {
    if (price === null || number.pct === null || number.pct === price) continue;
    if (number.kind === 'win' || number.kind === 'draw') expect(number.pct > price).toBe(planContinues);
    if (number.kind === 'limit') expect(price < number.pct).toBe(planContinues);
  }
  if (view.caveat !== null) expect(view.numbers.some((number) => number.kind === 'win')).toBe(false);
}

describe('the coach card agrees with its own lesson', () => {
  it('eight-three in the Big Blind against a Late raise: the likely-hands odds sit below the price, next to "fold"', () => {
    const fact = buildHandFacts(bigBlindCalls('8d 3c', 5), { kind: 'table' }).decisions[0];
    if (fact === undefined) throw new Error('no decision');
    expect(fact).toMatchObject({ played: 'call', plan: 'fold', leak: 'looseCall', oddsBasis: { kind: 'raise', seat: 'late' } });
    const view = keyNumbers(fact, 'table');
    expect(view.street).toBe('Before the flop');
    const win = view.numbers.find((number) => number.kind === 'win');
    expect(win?.label).toMatch(/^Win odds vs a Late raiser \d+%$/u);
    expect(win?.pct ?? 100).toBeLessThan(fact.callPricePct ?? 0);
    expect(win?.help).toContain('starting-hand chart');
    expect(view.caveat).toBeNull();
    expect(lessonFor(fact)).toMatch(/^Against a raise, fold eight-three, different suits/u);
  });

  it('ace-eight in the Big Blind against a Late raise: odds above the price are explained, not shown beside "fold"', () => {
    const fact = buildHandFacts(bigBlindCalls('Ah 8c', 5), { kind: 'table' }).decisions[0];
    if (fact === undefined) throw new Error('no decision');
    expect(fact).toMatchObject({ plan: 'fold', oddsAgreeWithPlan: false, actingOrder: 'first' });
    const view = keyNumbers(fact, 'table');
    expect(view.numbers.map((number) => number.kind)).toEqual(['price', 'chart']);
    expect(view.caveat).toContain('above the call price. The lab\'s starting-hand chart folds this hand against the raise.');
    expect(view.caveat).not.toContain('often have to fold');
    expect(offlineCoachText(buildHandFacts(bigBlindCalls('Ah 8c', 5), { kind: 'table' })).explanation).toContain('The lab\'s starting-hand chart folds this hand against the raise.');
  });

  it('labels the call-versus-fold estimate with its showdown assumption', () => {
    const imported = readHandFile(syntheticDemoHistory());
    if (imported.kind !== 'pokerstars') throw new Error('the built-in demo hands could not be read');
    const fact = imported.records
      .flatMap((record) => buildHandFacts(record, { kind: 'imported', iterations: 300 }).decisions)
      .find((decision) => decision.chipCost !== null && decision.played === 'call' && decision.plan === 'fold');
    if (fact === undefined) throw new Error('no call-versus-fold estimate was found in the demo hands');
    const cost = keyNumbers(fact, 'imported').numbers.find((number) => number.kind === 'cost');
    expect(cost?.label).toMatch(/^Call-versus-fold estimate: about \d+ chips$/u);
    expect(cost?.help).toContain('no further betting');
    expect(cost?.help).toContain('compared with folding');
  });

  it('holds for every decision of the synthetic demo hands', () => {
    for (const record of readHandFile(syntheticDemoHistory()).records) {
      for (const fact of buildHandFacts(record, { kind: 'imported', iterations: 300 }).decisions) expectConsistent(fact);
    }
  });

  it('holds over hundreds of hands played by the table agents', () => {
    const rng = createRng(2024);
    const bots: Bot[] = [BOTS.station, BOTS.maniac, BOTS.rock, BOTS.solid, BOTS.station, BOTS.maniac];
    let checked = 0;
    for (let round = 0; round < 240; round += 1) {
      const hand = new Hand({ seats: bots.map((_, index) => ({ name: `A${String(index)}`, stack: 1000 })), button: round % 6, smallBlind: 5, bigBlind: 10, rng });
      playOut(hand, bots, rng);
      const facts = buildHandFacts(recordHand(hand, round % 6, `agents-${String(round)}`, 0), { kind: 'table', iterations: 150 });
      for (const fact of facts.decisions) {
        expectConsistent(fact);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(400);
  }, 30_000);
});

describe('a hand with no raise', () => {
  it('prices nothing before the flop when nobody raised', () => {
    const holes = ['2c 3d', '4c 5d', '9h 9d', '6c 4h', 'Kh Qh', 'Js Th'];
    const hand = new Hand({ seats: holes.map((_, index) => ({ name: `P${String(index)}`, stack: 1000 })), button: 0, smallBlind: 5, bigBlind: 10, rng: createRng(1), deck: stackedDeck(holes, 'Ks 7h 2d 3s 8s') });
    const actions: PlayerAction[] = [{ type: 'raise', to: 30 }];
    for (const action of actions) hand.act(action);
    while (!hand.finished) hand.act({ type: 'fold' });
    const fact = buildHandFacts(recordHand(hand, 3, 'open', 0), { kind: 'table' }).decisions[0];
    expect(fact?.callPricePct).toBeNull();
    expect(fact?.oddsBasis).toEqual({ kind: 'random' });
  });
});
