import type { MadeHand } from '../core/madeHand';

export type ShowdownContext = 'open' | 'bet' | 'raise';

/** Original practice assumptions. Each count is a relative weight for one legal opponent combination. */
export const showdownModel = {
  callsOpenBet: (hand: MadeHand): boolean => hand === 'strong' || hand === 'topPair',
  betWeights: { strong: 6, topPair: 4, weakPair: 2, draw: 3, nothing: 1 },
  raiseWeights: { strong: 12, topPair: 6, weakPair: 2, draw: 3, nothing: 1 },
} as const;
