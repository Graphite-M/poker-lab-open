import { DECK_SIZE, type Card, type Rng } from './cards';
import { evaluate } from './evaluate';

export interface EquityRequest {
  /** The two cards we hold. */
  hero: readonly Card[];
  /** Community cards already dealt: 0, 3, 4 or 5 of them. */
  board: readonly Card[];
  /** Opponents whose two cards we know. */
  knownOpponents: readonly (readonly Card[])[];
  /** Opponents holding any two cards. */
  randomOpponents: number;
  iterations: number;
  rng: Rng;
}

export interface EquityResult {
  /** Share of deals won outright. */
  win: number;
  /** Share of deals where the best hand is shared. */
  tie: number;
  lose: number;
  /** Share of the pot we collect on average, ties split evenly. */
  equity: number;
  iterations: number;
}

const BOARD_SIZE = 5;
const ALLOWED_BOARD_SIZES = new Set([0, 3, 4, 5]);

function validate(request: EquityRequest): Card[] {
  const { hero, board, knownOpponents, randomOpponents, iterations } = request;
  if (hero.length !== 2) throw new Error('A hand is exactly two cards');
  if (!ALLOWED_BOARD_SIZES.has(board.length)) throw new Error('The board holds 0, 3, 4 or 5 cards');
  if (!Number.isInteger(randomOpponents) || randomOpponents < 0) {
    throw new Error('The number of random opponents must be zero or more');
  }
  if (knownOpponents.length + randomOpponents < 1) throw new Error('At least one opponent is required');
  if (!Number.isInteger(iterations) || iterations < 1) throw new Error('At least one iteration is required');

  const taken = new Uint8Array(DECK_SIZE);
  const mark = (card: Card): void => {
    if (!Number.isInteger(card) || card < 0 || card >= DECK_SIZE) throw new Error('Unknown card');
    if (taken[card] === 1) throw new Error('The same card is used twice');
    taken[card] = 1;
  };
  hero.forEach(mark);
  board.forEach(mark);
  for (const opponent of knownOpponents) {
    if (opponent.length !== 2) throw new Error('A hand is exactly two cards');
    opponent.forEach(mark);
  }

  const remaining: Card[] = [];
  for (let card = 0; card < DECK_SIZE; card += 1) {
    if (taken[card] === 0) remaining.push(card);
  }
  const needed = BOARD_SIZE - board.length + 2 * randomOpponents;
  if (needed > remaining.length) throw new Error('Too many opponents for one deck');
  return remaining;
}

/** Estimates how often the hero hand wins by dealing the unknown cards at random. */
export function estimateEquity(request: EquityRequest): EquityResult {
  const remaining = validate(request);
  const { hero, board, knownOpponents, randomOpponents, iterations, rng } = request;
  const boardMissing = BOARD_SIZE - board.length;
  const drawCount = boardMissing + 2 * randomOpponents;
  const seven: Card[] = [0, 0, ...board, ...Array<Card>(boardMissing).fill(0)];

  let wins = 0;
  let ties = 0;
  let potShare = 0;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    for (let index = 0; index < drawCount; index += 1) {
      const other = index + Math.floor(rng() * (remaining.length - index));
      const held = remaining[index] as Card;
      remaining[index] = remaining[other] as Card;
      remaining[other] = held;
    }
    for (let index = 0; index < boardMissing; index += 1) {
      seven[2 + board.length + index] = remaining[index] as Card;
    }

    seven[0] = hero[0] as Card;
    seven[1] = hero[1] as Card;
    const heroScore = evaluate(seven);

    let bestOpponent = -1;
    let sharing = 0;
    const totalOpponents = knownOpponents.length + randomOpponents;
    for (let opponent = 0; opponent < totalOpponents; opponent += 1) {
      if (opponent < knownOpponents.length) {
        const known = knownOpponents[opponent] as readonly Card[];
        seven[0] = known[0] as Card;
        seven[1] = known[1] as Card;
      } else {
        const offset = boardMissing + 2 * (opponent - knownOpponents.length);
        seven[0] = remaining[offset] as Card;
        seven[1] = remaining[offset + 1] as Card;
      }
      const score = evaluate(seven);
      if (score > bestOpponent) bestOpponent = score;
      if (score === heroScore) sharing += 1;
    }

    if (heroScore > bestOpponent) {
      wins += 1;
      potShare += 1;
    } else if (heroScore === bestOpponent) {
      ties += 1;
      potShare += 1 / (1 + sharing);
    }
  }

  return {
    win: wins / iterations,
    tie: ties / iterations,
    lose: (iterations - wins - ties) / iterations,
    equity: potShare / iterations,
    iterations,
  };
}
