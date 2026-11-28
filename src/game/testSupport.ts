import { createRng, fullDeck, parseCards, type Card } from '../core/cards';
import { Hand, type HandConfig, type PlayerAction } from './engine';

/** Helpers shared by the test files of this folder. Not used by the app itself. */

export const TEST_BLINDS = { smallBlind: 5, bigBlind: 10 };

/** Builds a deck that deals the given hands seat by seat and then the given board. */
export function stackedDeck(holes: string[], board: string): Card[] {
  const chosen = [...holes.flatMap(parseCards), ...parseCards(board)];
  const rest = fullDeck().filter((card) => !chosen.includes(card));
  return [...chosen, ...rest];
}

export function table(stacks: number[], overrides: Partial<HandConfig> = {}): Hand {
  return new Hand({
    seats: stacks.map((stack, index) => ({ name: `P${String(index)}`, stack })),
    button: 0,
    ...TEST_BLINDS,
    rng: createRng(1),
    ...overrides,
  });
}

export function play(hand: Hand, actions: PlayerAction[]): void {
  for (const action of actions) hand.act(action);
}

export const fold: PlayerAction = { type: 'fold' };
export const check: PlayerAction = { type: 'check' };
export const call: PlayerAction = { type: 'call' };
export const raiseTo = (to: number): PlayerAction => ({ type: 'raise', to });
