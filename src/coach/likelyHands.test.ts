import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import { Hand, type PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { stackedDeck } from '../game/testSupport';
import { likelyHands, preflopRoles } from './likelyHands';

/** Six seats, button 0: seat 1 small blind, 2 big blind, 3 early, 4 middle, 5 late. */
function sixSeats(holes: string[], board: string, actions: PlayerAction[]): HandRecord {
  const hand = new Hand({
    seats: holes.map((_, index) => ({ name: `P${String(index)}`, stack: 1000 })),
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    rng: createRng(1),
    deck: stackedDeck(holes, board),
  });
  for (const action of actions) hand.act(action);
  while (!hand.finished) hand.act(hand.legal().canCheck ? { type: 'check' } : { type: 'fold' });
  return recordHand(hand, 2, 'likely-test', 0);
}

const HOLES = ['2c 3d', '4c 5d', '8d 3c', '6c 4h', 'Kh Qh', 'Js Th'];
const fold: PlayerAction = { type: 'fold' };

describe('likely hands', () => {
  it('measures the big blind against the chart hands of the seat that raised, and says who acts first', () => {
    // Early and middle fold, the late seat raises, the button and small blind fold, the big blind calls.
    const record = sixSeats(HOLES, 'Ks 7h 2d 3s 8s', [fold, fold, { type: 'raise', to: 30 }, fold, fold, { type: 'call' }]);
    const callIndex = record.actions.findIndex((action) => action.seat === 2 && action.type === 'call');
    const likely = likelyHands({ record, actionIndex: callIndex, street: 'preflop', board: [], toCall: 20, bluffs: 'some' });
    expect(likely.basis).toEqual({ kind: 'raise', role: 'opener', seat: 'late', others: 0 });
    expect(likely.order).toBe('first');
    expect(likely.ranges).toHaveLength(1);
  });

  it('uses random cards when nobody has raised', () => {
    const record = sixSeats(HOLES, 'Ks 7h 2d 3s 8s', [fold, fold, fold, fold, { type: 'call' }]);
    const checkIndex = record.actions.findIndex((action) => action.seat === 2 && action.street === 'preflop' && action.type !== 'post');
    const likely = likelyHands({ record, actionIndex: checkIndex, street: 'preflop', board: [], toCall: 0, bluffs: 'some' });
    expect(likely.basis).toEqual({ kind: 'random' });
    expect(likely.order).toBeNull();
  });

  it('reads roles before the flop: opener, caller, re-raiser', () => {
    const record = sixSeats(HOLES, 'Ks 7h 2d 3s 8s', [{ type: 'raise', to: 30 }, { type: 'call' }, { type: 'raise', to: 90 }, fold, fold, fold, fold, fold]);
    expect(preflopRoles(record, Number.POSITIVE_INFINITY).slice(3)).toEqual(['opener', 'caller', 'reraiser']);
  });

  it('narrows a bettor after the flop to the hands that bet, with fewer bluffs against a player who calls', () => {
    const record = sixSeats(HOLES, 'Ks 7h 2d 3s 8s', [fold, fold, { type: 'raise', to: 30 }, fold, fold, { type: 'call' }, { type: 'check' }, { type: 'bet', to: 40 }, { type: 'call' }]);
    const flopCall = record.actions.findIndex((action) => action.seat === 2 && action.street === 'flop' && action.type === 'call');
    const board = record.board.slice(0, 3);
    const some = likelyHands({ record, actionIndex: flopCall, street: 'flop', board, toCall: 40, bluffs: 'some' });
    const few = likelyHands({ record, actionIndex: flopCall, street: 'flop', board, toCall: 40, bluffs: 'few' });
    expect(some.basis).toEqual({ kind: 'bet', raise: false, river: false, bluffs: 'some', others: 0 });
    expect(some.order).toBe('first');
    const weight = (range: (typeof some.ranges)[number] | undefined): number => (range ?? []).reduce((sum, hand) => sum + hand.weight, 0);
    expect(weight(few.ranges[0])).toBeLessThan(weight(some.ranges[0]));
  });
});
