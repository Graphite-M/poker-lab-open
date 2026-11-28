import { DECK_SIZE, RANK_SYMBOLS, SUIT_COUNT, makeCard, type Card, type Rng } from './cards';
import { evaluate } from './evaluate';
import { classifyMadeHand } from './madeHand';

/**
 * Hand ranges: the hands a player is likely to hold after what they did, as weighted two-card
 * combinations. The coach measures the chance to win against these instead of against random cards,
 * because someone who raised or bet rarely holds random cards.
 */

export interface WeightedHand {
  cards: readonly [Card, Card];
  weight: number;
}

export type HandRange = readonly WeightedHand[];

/** All 1,326 two-card hands. */
export const COMBOS_IN_DECK = 1326;

function classCombos(handClass: string): [Card, Card][] {
  const high = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const low = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  const suffix = handClass.slice(2);
  if (high < 0 || low < 0 || high < low) throw new Error(`"${handClass}" is not a hand class`);
  const combos: [Card, Card][] = [];
  for (let first = 0; first < SUIT_COUNT; first += 1) {
    for (let second = 0; second < SUIT_COUNT; second += 1) {
      if (high === low) {
        if (second > first) combos.push([makeCard(high, first), makeCard(low, second)]);
      } else if (suffix === 's' ? first === second : suffix === 'o' && first !== second) {
        combos.push([makeCard(high, first), makeCard(low, second)]);
      }
    }
  }
  if (combos.length === 0) throw new Error(`"${handClass}" is not a hand class`);
  return combos;
}

/** Every combination of the given starting-hand classes ("AKs", "AKo", "77"), each with weight 1. */
export function rangeOfClasses(classes: Iterable<string>): HandRange {
  const range: WeightedHand[] = [];
  for (const handClass of classes) {
    for (const cards of classCombos(handClass)) range.push({ cards, weight: 1 });
  }
  return range;
}

function everyHand(): HandRange {
  const range: WeightedHand[] = [];
  for (let first = 0; first < DECK_SIZE; first += 1) {
    for (let second = first + 1; second < DECK_SIZE; second += 1) range.push({ cards: [first, second], weight: 1 });
  }
  return range;
}

const ANY_TWO: HandRange = everyHand();

/** Any two cards. */
export function anyTwoCards(): HandRange {
  return ANY_TWO;
}

/** The share of all two-card hands a range of whole classes covers, from 0 to 1. */
export function rangeShare(range: HandRange): number {
  return range.reduce((sum, hand) => sum + hand.weight, 0) / COMBOS_IN_DECK;
}

export interface BettingOptions {
  /** Weight of a hand with no pair and no draw: how often such a hand bets anyway. */
  bluffWeight: number;
  /** The bet is a raise of a bet: weak pairs drop out too. */
  raise: boolean;
}

/** A draw raises less often than it calls: half of the draws count in a raising range. */
const DRAW_RAISE_SHARE = 0.5;

/**
 * The part of a range that bets on this board. Top pair or better bets in full, and so do a weak pair
 * and a flush or straight draw before the river; a hand with nothing bets only as a bluff, at
 * `bluffWeight`. On the river and in a raise, a weak pair counts as a bluff too (it rarely bets for
 * value there), and a raise holds half of the draws and half the bluffs.
 */
export function bettingPart(range: HandRange, board: readonly Card[], options: BettingOptions): HandRange {
  const narrowed: WeightedHand[] = [];
  const dead = new Set(board);
  const river = board.length === 5;
  for (const hand of range) {
    if (dead.has(hand.cards[0]) || dead.has(hand.cards[1])) continue;
    const made = classifyMadeHand(hand.cards, board);
    // A raise is a bluff about half as often as a bet.
    let share = options.raise ? options.bluffWeight / 2 : options.bluffWeight;
    if (made === 'strong' || made === 'topPair') share = 1;
    else if (made === 'draw') share = options.raise ? DRAW_RAISE_SHARE : 1;
    else if (made === 'weakPair' && !options.raise && !river) share = 1;
    const weight = hand.weight * share;
    if (weight > 0) narrowed.push({ cards: hand.cards, weight });
  }
  return narrowed;
}

export interface RangeEquityRequest {
  hero: readonly [Card, Card];
  /** Community cards already dealt: 0, 3, 4 or 5. */
  board: readonly Card[];
  /** One range per opponent still in the hand. */
  opponents: readonly HandRange[];
  iterations: number;
  rng: Rng;
}

/** A range without the hands that use a dead card, as cumulative weights for sampling. */
interface Sampler {
  hands: (readonly [Card, Card])[];
  cumulative: number[];
  total: number;
}

function samplerOf(range: HandRange, dead: Uint8Array): Sampler {
  const hands: (readonly [Card, Card])[] = [];
  const cumulative: number[] = [];
  let total = 0;
  for (const hand of range) {
    if (hand.weight <= 0 || dead[hand.cards[0]] === 1 || dead[hand.cards[1]] === 1) continue;
    total += hand.weight;
    hands.push(hand.cards);
    cumulative.push(total);
  }
  return { hands, cumulative, total };
}

function pick(sampler: Sampler, rng: Rng): readonly [Card, Card] {
  const target = rng() * sampler.total;
  let low = 0;
  let high = sampler.cumulative.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sampler.cumulative[middle] as number) > target) high = middle;
    else low = middle + 1;
  }
  return sampler.hands[low] as readonly [Card, Card];
}

const BOARD_SIZE = 5;
/** Draws of one opponent's hand before an iteration is given up because the ranges keep colliding. */
const MAX_TRIES = 40;

/**
 * Share of the pot the hero collects on average at a showdown against these ranges, ties split,
 * from 0 to 1. Null when a range holds no hand that fits the cards already known.
 */
export function equityAgainstRanges(request: RangeEquityRequest): number | null {
  const { hero, board, opponents, iterations, rng } = request;
  if (opponents.length === 0) throw new Error('At least one opponent is required');
  if (board.length !== 0 && (board.length < 3 || board.length > BOARD_SIZE)) throw new Error('The board holds 0, 3, 4 or 5 cards');
  const known = new Uint8Array(DECK_SIZE);
  for (const card of [...hero, ...board]) {
    if (known[card] === 1) throw new Error('The same card is used twice');
    known[card] = 1;
  }
  const samplers = opponents.map((range) => samplerOf(range, known));
  if (samplers.some((sampler) => sampler.total <= 0)) return null;

  const taken = new Uint8Array(DECK_SIZE);
  const seven: Card[] = Array<Card>(7).fill(0);
  const missing = BOARD_SIZE - board.length;
  let counted = 0;
  let share = 0;

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    taken.set(known);
    const held: (readonly [Card, Card])[] = [];
    let dealt = true;
    for (const sampler of samplers) {
      let chosen: readonly [Card, Card] | null = null;
      for (let attempt = 0; attempt < MAX_TRIES && chosen === null; attempt += 1) {
        const candidate = pick(sampler, rng);
        if (taken[candidate[0]] === 0 && taken[candidate[1]] === 0) chosen = candidate;
      }
      if (chosen === null) {
        dealt = false;
        break;
      }
      taken[chosen[0]] = 1;
      taken[chosen[1]] = 1;
      held.push(chosen);
    }
    if (!dealt) continue;

    for (let index = 0; index < board.length; index += 1) seven[2 + index] = board[index] as Card;
    for (let index = 0; index < missing; index += 1) {
      let card = Math.floor(rng() * DECK_SIZE);
      while (taken[card] === 1) card = Math.floor(rng() * DECK_SIZE);
      taken[card] = 1;
      seven[2 + board.length + index] = card;
    }

    seven[0] = hero[0];
    seven[1] = hero[1];
    const heroScore = evaluate(seven);
    let best = -1;
    let sharing = 0;
    for (const cards of held) {
      seven[0] = cards[0];
      seven[1] = cards[1];
      const score = evaluate(seven);
      if (score > best) best = score;
      if (score === heroScore) sharing += 1;
    }
    counted += 1;
    if (heroScore > best) share += 1;
    else if (heroScore === best) share += 1 / (1 + sharing);
  }
  return counted === 0 ? null : share / counted;
}
