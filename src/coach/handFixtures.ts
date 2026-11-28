import { createRng } from '../core/cards';
import { Hand, type PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { stackedDeck } from '../game/testSupport';
import { buildHandFacts } from './facts';
import { factLines } from './wording';

/** Hands played to the end with a fixed deck, for the tests of what a coach's take may say about them. */

/** Six seats, button 0, the player in the big blind (seat 2); the hand is played to the end with checks and folds. */
export function bigBlindHand(hole: string, actions: PlayerAction[], id: string, board = 'Ks 7h 2d 3s 8s'): HandRecord {
  const holes = ['2c 3d', '4c 5d', hole, '6c 4h', 'Kh Qh', 'Ad Kd'];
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
  return recordHand(hand, 2, id, 0);
}

export const fold: PlayerAction = { type: 'fold' };
export const check: PlayerAction = { type: 'check' };
export const call: PlayerAction = { type: 'call' };
export const bet = (to: number): PlayerAction => ({ type: 'bet', to });

/** Nine-five in the big blind calls a late raise and two postflop bets, then folds the river. */
export const nineFive = bigBlindHand(
  '9h 5s',
  [fold, fold, { type: 'raise', to: 30 }, fold, fold, call, check, bet(40), call, check, bet(100), call, check, bet(250), fold],
  'nine-five',
);
export const nineFiveFacts = buildHandFacts(nineFive, { kind: 'table', iterations: 800 });
export const nineFiveLines = factLines(nineFiveFacts);
export const loss = String(-nineFiveFacts.resultChips);

/** The ace-king hand: everyone folds to the small blind, who calls; the player checks ace-king, where the plan raises, and misses the board. */
export const aceKing = bigBlindHand('Ac Kc', [fold, fold, fold, fold, call, check], 'ace-king', '9s 7h 2d 3s 8s');
export const aceKingFacts = buildHandFacts(aceKing, { kind: 'table', iterations: 400 });
