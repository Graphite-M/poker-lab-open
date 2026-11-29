export type Rng = () => number;
export type HonestAction = 'fold' | 'call' | 'check';
export interface HonestPlayerView {
  hole: readonly number[];
  board: readonly number[];
  legal: { canCheck: boolean };
}
export interface PlayerAction { type: HonestAction }

function rankOf(card: number): number { return card >> 2; }
function suitOf(card: number): number { return card & 3; }
function fullDeck(): number[] { return Array.from({ length: 52 }, (_, card) => card); }

type PyCard = { rank: number; suit: number };

function pyCard(card: number): PyCard {
  const rank = rankOf(card) + 2;
  const suit = [16, 8, 4, 2][suitOf(card)];
  if (suit === undefined) throw new Error('Unknown suit in Poker Lab card');
  return { rank, suit };
}

function searchTwoPair(cards: readonly PyCard[]): number[] {
  const ranks: number[] = [];
  const seen = new Set<number>();
  for (const card of cards) {
    if (seen.has(card.rank)) ranks.push(card.rank);
    seen.add(card.rank);
  }
  return ranks.sort((a, b) => b - a).slice(0, 2);
}

function searchThreeCard(cards: readonly PyCard[]): number {
  let bits = 0n;
  for (const card of cards) bits += 1n << BigInt((card.rank - 1) * 3);
  let rank = -1;
  for (let candidate = 2; candidate <= 14; candidate += 1) {
    bits >>= 3n;
    if ((bits & 7n) >= 3n) rank = candidate;
  }
  return rank;
}

function searchStraight(cards: readonly PyCard[]): number {
  let bits = 0;
  for (const card of cards) bits |= 1 << card.rank;
  let rank = -1;
  for (let start = 2; start <= 14; start += 1) {
    let found = true;
    for (let offset = 0; offset < 5; offset += 1) {
      if (((bits >> (start + offset)) & 1) !== 1) found = false;
    }
    if (found) rank = start;
  }
  return rank;
}

function searchFlush(cards: readonly PyCard[]): number {
  let best = -1;
  for (let suit = 2; suit <= 16; suit <<= 1) {
    const ranks = cards.filter((card) => card.suit === suit).map((card) => card.rank);
    if (ranks.length >= 5) best = Math.max(best, ...ranks);
  }
  return best;
}

function searchFullHouse(cards: readonly PyCard[]): [number | null, number | null] {
  const counts = new Map<number, number>();
  for (const card of cards) counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  const triples: number[] = [];
  const pairs: number[] = [];
  for (const [rank, count] of [...counts].sort(([a], [b]) => a - b)) {
    if (count >= 3) triples.push(rank);
    if (count >= 2) pairs.push(rank);
  }
  const pairRanks = pairs.filter((rank) => !triples.includes(rank));
  if (triples.length === 2) pairRanks.push(Math.min(...triples));
  return [triples.length === 0 ? null : Math.max(...triples), pairRanks.length === 0 ? null : Math.max(...pairRanks)];
}

function searchFourCard(cards: readonly PyCard[]): number {
  const counts = new Map<number, number>();
  for (const card of cards) counts.set(card.rank, (counts.get(card.rank) ?? 0) + 1);
  for (const rank of [...counts.keys()].sort((a, b) => a - b)) {
    if ((counts.get(rank) ?? 0) >= 4) return rank;
  }
  return 0;
}

function searchStraightFlush(cards: readonly PyCard[]): number {
  let flushCards: PyCard[] = [];
  for (let suit = 2; suit <= 16; suit <<= 1) {
    const suited = cards.filter((card) => card.suit === suit);
    if (suited.length >= 5) flushCards = suited;
  }
  return searchStraight(flushCards);
}

function categoryAndInfo(hole: readonly PyCard[], community: readonly PyCard[]): number {
  const cards = [...hole, ...community];
  const straightFlush = searchStraightFlush(cards);
  if (straightFlush !== -1) return (1 << 15) | (straightFlush << 4);

  const quads = searchFourCard(cards);
  if (quads !== 0) return (1 << 14) | (quads << 4);

  const [trips, paired] = searchFullHouse(cards);
  if (trips !== null && paired !== null) return (1 << 13) | (trips << 4) | paired;

  const flush = searchFlush(cards);
  if (flush !== -1) return (1 << 12) | (flush << 4);

  const straight = searchStraight(cards);
  if (straight !== -1) return (1 << 11) | (straight << 4);

  const triple = searchThreeCard(cards);
  if (triple !== -1) return (1 << 10) | (triple << 4);

  const twoPair = searchTwoPair(cards);
  if (twoPair.length === 2) return (1 << 9) | ((twoPair[0] ?? 0) << 4) | (twoPair[1] ?? 0);

  let pairRank = 0;
  const seen = new Set<number>();
  for (const card of cards) {
    if (seen.has(card.rank)) pairRank = Math.max(pairRank, card.rank);
    seen.add(card.rank);
  }
  if (pairRank !== 0) return (1 << 8) | (pairRank << 4);

  const holeRanks = hole.map((card) => card.rank).sort((a, b) => a - b);
  return ((holeRanks[1] ?? 0) << 4) | (holeRanks[0] ?? 0);
}

/** Exact integer ranking port of PyPokerEngine's HandEvaluator.eval_hand at the pinned commit. */
export function evaluatePyPokerEngine(holeIds: readonly number[], boardIds: readonly number[]): number {
  if (holeIds.length !== 2 || boardIds.length > 5) throw new Error('Invalid private/public card count');
  const hole = holeIds.map(pyCard);
  const community = boardIds.map(pyCard);
  const holeRanks = hole.map((card) => card.rank).sort((a, b) => a - b);
  const holeFlag = ((holeRanks[1] ?? 0) << 4) | (holeRanks[0] ?? 0);
  return (categoryAndInfo(hole, community) << 8) | holeFlag;
}

function sample(cards: readonly number[], count: number, rng: Rng): number[] {
  if (count < 0 || count > cards.length) throw new Error('Cannot sample requested card count');
  const pool = [...cards];
  const selected: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const pickedIndex = index + Math.floor(rng() * (pool.length - index));
    const held = pool[index] as number;
    pool[index] = pool[pickedIndex] as number;
    pool[pickedIndex] = held;
    selected.push(pool[index] as number);
  }
  return selected;
}

/** PyPokerEngine card_utils estimator: random opponent holes, 1000 by default, ties count as wins. */
export function estimatePyPokerEngineWinRate(
  hole: readonly number[],
  board: readonly number[],
  rng: Rng,
  simulations = 1000,
): number {
  if (hole.length !== 2 || board.length > 5 || simulations < 1) throw new Error('Invalid estimator input');
  const known = new Set([...hole, ...board]);
  if (known.size !== hole.length + board.length) throw new Error('Known cards contain a duplicate');
  const unseen = fullDeck().filter((card) => !known.has(card));
  let wins = 0;
  for (let simulation = 0; simulation < simulations; simulation += 1) {
    const boardRunout = sample(unseen, 5 - board.length, rng);
    const fullBoard = [...board, ...boardRunout];
    const remaining = unseen.filter((card) => !boardRunout.includes(card));
    const opponentCards = sample(remaining, 10, rng);
    let bestOpponent = Number.NEGATIVE_INFINITY;
    for (let opponent = 0; opponent < 5; opponent += 1) {
      const opponentHole = opponentCards.slice(opponent * 2, opponent * 2 + 2);
      bestOpponent = Math.max(bestOpponent, evaluatePyPokerEngine(opponentHole, fullBoard));
    }
    if (evaluatePyPokerEngine(hole, fullBoard) >= bestOpponent) wins += 1;
  }
  return wins / simulations;
}

/** Faithful tutorial policy for a six-player table; action sizes are inherited from the legal local call. */
export function mapHonestAction(winRate: number, canCheck: boolean): PlayerAction {
  if (winRate >= 1 / 6) return { type: canCheck ? 'check' : 'call' };
  return { type: 'fold' };
}

export function decideHonestPlayer(view: HonestPlayerView, rng: Rng, simulations = 1000): PlayerAction {
  const winRate = estimatePyPokerEngineWinRate(view.hole, view.board, rng, simulations);
  return mapHonestAction(winRate, view.legal.canCheck);
}
