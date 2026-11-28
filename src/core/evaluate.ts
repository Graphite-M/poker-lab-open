import { RANK_COUNT, SUIT_COUNT, rankOf, suitOf, type Card } from './cards';

export const HandCategory = {
  HighCard: 0,
  Pair: 1,
  TwoPair: 2,
  Trips: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  Quads: 7,
  StraightFlush: 8,
} as const;
export type HandCategory = (typeof HandCategory)[keyof typeof HandCategory];

const CATEGORY_UNIT = RANK_COUNT ** 5;
const WHEEL_MASK = 0x100f;
const FIVE_HIGH = 3;

// Scratch buffers reused across calls: evaluate runs millions of times in simulations.
const rankCounts = new Uint8Array(RANK_COUNT);
const suitCounts = new Uint8Array(SUIT_COUNT);
const suitMasks = new Uint16Array(SUIT_COUNT);
const top = new Uint8Array(5);

function pack(category: HandCategory, a = 0, b = 0, c = 0, d = 0, e = 0): number {
  return category * CATEGORY_UNIT + a * 28561 + b * 2197 + c * 169 + d * 13 + e;
}

/** Highest rank of a five-card run inside the mask, or -1 when there is none. */
function straightHigh(mask: number): number {
  for (let high = RANK_COUNT - 1; high >= 4; high -= 1) {
    if (((mask >> (high - 4)) & 0x1f) === 0x1f) return high;
  }
  return (mask & WHEEL_MASK) === WHEEL_MASK ? FIVE_HIGH : -1;
}

/** Writes the highest `count` ranks of the mask into `top`, padding with zero. */
function collectTop(mask: number, count: number): void {
  let found = 0;
  for (let rank = RANK_COUNT - 1; rank >= 0 && found < count; rank -= 1) {
    if ((mask >> rank) & 1) {
      top[found] = rank;
      found += 1;
    }
  }
  top.fill(0, found);
}

/**
 * Scores the best five-card poker hand inside 5 to 7 cards.
 * A higher score is a better hand; equal scores split the pot.
 */
export function evaluate(cards: readonly Card[]): number {
  const size = cards.length;
  if (size < 5 || size > 7) {
    throw new Error(`evaluate needs 5 to 7 cards, got ${String(size)}`);
  }

  rankCounts.fill(0);
  suitCounts.fill(0);
  suitMasks.fill(0);
  let rankMask = 0;
  for (let index = 0; index < size; index += 1) {
    const card = cards[index] as Card;
    const rank = rankOf(card);
    const suit = suitOf(card);
    rankCounts[rank] = (rankCounts[rank] as number) + 1;
    suitCounts[suit] = (suitCounts[suit] as number) + 1;
    suitMasks[suit] = (suitMasks[suit] as number) | (1 << rank);
    rankMask |= 1 << rank;
  }

  let flushMask = 0;
  for (let suit = 0; suit < SUIT_COUNT; suit += 1) {
    if ((suitCounts[suit] as number) >= 5) flushMask = suitMasks[suit] as number;
  }
  if (flushMask !== 0) {
    const high = straightHigh(flushMask);
    if (high >= 0) return pack(HandCategory.StraightFlush, high);
  }

  let quads = -1;
  let tripsHigh = -1;
  let tripsLow = -1;
  let pairHigh = -1;
  let pairLow = -1;
  for (let rank = RANK_COUNT - 1; rank >= 0; rank -= 1) {
    const count = rankCounts[rank] as number;
    if (count === 4) {
      quads = rank;
    } else if (count === 3) {
      if (tripsHigh < 0) tripsHigh = rank;
      else if (tripsLow < 0) tripsLow = rank;
    } else if (count === 2) {
      if (pairHigh < 0) pairHigh = rank;
      else if (pairLow < 0) pairLow = rank;
    }
  }

  if (quads >= 0) {
    collectTop(rankMask & ~(1 << quads), 1);
    return pack(HandCategory.Quads, quads, top[0]);
  }
  if (tripsHigh >= 0 && (tripsLow >= 0 || pairHigh >= 0)) {
    return pack(HandCategory.FullHouse, tripsHigh, Math.max(tripsLow, pairHigh));
  }
  if (flushMask !== 0) {
    collectTop(flushMask, 5);
    return pack(HandCategory.Flush, top[0], top[1], top[2], top[3], top[4]);
  }
  const high = straightHigh(rankMask);
  if (high >= 0) return pack(HandCategory.Straight, high);
  if (tripsHigh >= 0) {
    collectTop(rankMask & ~(1 << tripsHigh), 2);
    return pack(HandCategory.Trips, tripsHigh, top[0], top[1]);
  }
  if (pairHigh >= 0 && pairLow >= 0) {
    collectTop(rankMask & ~(1 << pairHigh) & ~(1 << pairLow), 1);
    return pack(HandCategory.TwoPair, pairHigh, pairLow, top[0]);
  }
  if (pairHigh >= 0) {
    collectTop(rankMask & ~(1 << pairHigh), 3);
    return pack(HandCategory.Pair, pairHigh, top[0], top[1], top[2]);
  }
  collectTop(rankMask, 5);
  return pack(HandCategory.HighCard, top[0], top[1], top[2], top[3], top[4]);
}

export function categoryOf(score: number): HandCategory {
  return Math.floor(score / CATEGORY_UNIT) as HandCategory;
}
