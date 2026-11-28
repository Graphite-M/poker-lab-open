import { Hand, type PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { stackedDeck } from '../game/testSupport';
import { createRng } from '../core/cards';

/**
 * One fixed, fully played table hand used by the coach tests and the live backend check.
 * The player (seat 5, late seat) raises a pair of nines, calls a flop bet the plan folds
 * (a weak pair facing a price above one fifth of the pot), then folds the turn.
 */
export const SAMPLE_HERO_SEAT = 5;

/** Screen names that look like real ones, so tests can prove no name reaches a prompt. */
export const SAMPLE_OPPONENT_NAMES: readonly string[] = ['VegasViktor', 'QuietQuinn', 'MrBlueSky', 'TightTara77', 'Ada.L'];

export function sampleTableHand(): HandRecord {
  const deck = stackedDeck(['2c 3d', '4c 5d', 'Kd Jc', '6c 8d', 'Ah 4s', '9h 9d'], 'Ks 7h 2d 3c 8s');
  const hand = new Hand({
    seats: [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName'].map((name) => ({ name, stack: 1000 })),
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    rng: createRng(1),
    deck,
  });
  const actions: PlayerAction[] = [
    { type: 'fold' },
    { type: 'fold' },
    { type: 'raise', to: 30 },
    { type: 'fold' },
    { type: 'fold' },
    { type: 'call' },
    { type: 'bet', to: 40 },
    { type: 'call' },
    { type: 'bet', to: 80 },
    { type: 'fold' },
  ];
  for (const action of actions) hand.act(action);
  return recordHand(hand, SAMPLE_HERO_SEAT, 'sample-table-hand', 0);
}

/**
 * A routine table hand: the player (seat 5) folds seven-two before the flop, as the plan does, and
 * everyone else folds to the big blind. Nothing a model could add.
 */
export function sampleFoldHand(): HandRecord {
  const deck = stackedDeck(['2c 3d', '4c 5d', 'Kd Jc', '6c 8d', 'Ah 4s', '7c 2d'], 'Ks 7h 2h 3c 8s');
  const hand = new Hand({
    seats: [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName'].map((name) => ({ name, stack: 1000 })),
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    rng: createRng(2),
    deck,
  });
  for (const action of [{ type: 'fold' }, { type: 'fold' }, { type: 'fold' }, { type: 'fold' }, { type: 'fold' }] satisfies PlayerAction[]) {
    hand.act(action);
  }
  return recordHand(hand, SAMPLE_HERO_SEAT, 'sample-fold-hand', 0);
}

/**
 * The player in seat 5 holds a pair of aces. An agent raises,
 * and the player only calls, where the plan re-raises; on the flop the player bets, as the plan does,
 * and the agent folds.
 */
export function sampleAcesHand(): HandRecord {
  const deck = stackedDeck(['2c 3d', '4c 5d', '8h 6s', 'Qs Jh', '9c 4h', 'As Ad'], 'Kd 7c 2h 9s 4d');
  const hand = new Hand({
    seats: [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName'].map((name) => ({ name, stack: 1000 })),
    button: 0,
    smallBlind: 5,
    bigBlind: 10,
    rng: createRng(3),
    deck,
  });
  const actions: PlayerAction[] = [
    { type: 'raise', to: 30 },
    { type: 'fold' },
    { type: 'call' },
    { type: 'fold' },
    { type: 'fold' },
    { type: 'fold' },
    { type: 'check' },
    { type: 'bet', to: 40 },
    { type: 'fold' },
  ];
  for (const action of actions) hand.act(action);
  return recordHand(hand, SAMPLE_HERO_SEAT, 'sample-aces-hand', 0);
}
