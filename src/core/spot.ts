import type { Card } from './cards';
import { classifyMadeHand } from './madeHand';
import { countOuts } from './odds';
import type { PostflopSpot } from './schema';

export interface SpotInput {
  hole: readonly Card[];
  board: readonly Card[];
  /** Everything in the middle, including the bet being faced. */
  pot: number;
  toCall: number;
  streetsBet: number;
  facingRaise: boolean;
  callEndsBetting: boolean;
}

/** Turns the raw facts of a post-flop decision into the terms the schema reasons in. */
export function describeSpot(input: SpotInput): PostflopSpot {
  const cardsToCome = 5 - input.board.length;
  if (cardsToCome !== 0 && cardsToCome !== 1 && cardsToCome !== 2) {
    throw new Error('A post-flop spot needs 3 to 5 board cards');
  }
  return {
    made: classifyMadeHand(input.hole, input.board),
    outs: countOuts(input.hole, input.board),
    cardsToCome,
    potBeforeCall: input.pot,
    toCall: input.toCall,
    streetsBet: input.streetsBet,
    facingRaise: input.facingRaise,
    callEndsBetting: input.callEndsBetting,
  };
}
