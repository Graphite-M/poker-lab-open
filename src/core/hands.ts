import { RANK_COUNT, RANK_SYMBOLS, SUIT_COUNT, makeCard, rankOf, suitOf, type Card, type Rng } from './cards';

interface ParsedHandClass {
  high: number;
  low: number;
  suited: boolean;
  pair: boolean;
}

/** Hand classes are written like "AKs" (suited), "AKo" (two suits) or "77" (pair). */
function parseHandClass(handClass: string): ParsedHandClass {
  const high = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const low = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  const suffix = handClass.slice(2);
  const pair = high === low;
  const suffixFits = pair ? suffix === '' : suffix === 's' || suffix === 'o';
  if (handClass.length < 2 || high < 0 || low < 0 || high < low || !suffixFits) {
    throw new Error(`"${handClass}" is not a hand class`);
  }
  return { high, low, suited: suffix === 's', pair };
}

export function handClassOf(first: Card, second: Card): string {
  const high = Math.max(rankOf(first), rankOf(second));
  const low = Math.min(rankOf(first), rankOf(second));
  const symbols = RANK_SYMBOLS.charAt(high) + RANK_SYMBOLS.charAt(low);
  if (high === low) return symbols;
  return symbols + (suitOf(first) === suitOf(second) ? 's' : 'o');
}

/** All 169 classes, strongest ranks first. */
export function allHandClasses(): string[] {
  const classes: string[] = [];
  for (let high = RANK_COUNT - 1; high >= 0; high -= 1) {
    for (let low = high; low >= 0; low -= 1) {
      const symbols = RANK_SYMBOLS.charAt(high) + RANK_SYMBOLS.charAt(low);
      if (high === low) classes.push(symbols);
      else classes.push(`${symbols}s`, `${symbols}o`);
    }
  }
  return classes;
}

/** How many concrete two-card combinations belong to the class. */
export function combosOf(handClass: string): number {
  const parsed = parseHandClass(handClass);
  if (parsed.pair) return 6;
  return parsed.suited ? 4 : 12;
}

/** Deals two concrete cards of the class with random suits, higher card first. */
export function sampleHand(handClass: string, rng: Rng): [Card, Card] {
  const parsed = parseHandClass(handClass);
  const firstSuit = Math.floor(rng() * SUIT_COUNT);
  if (parsed.suited) {
    return [makeCard(parsed.high, firstSuit), makeCard(parsed.low, firstSuit)];
  }
  const secondSuit = (firstSuit + 1 + Math.floor(rng() * (SUIT_COUNT - 1))) % SUIT_COUNT;
  return [makeCard(parsed.high, firstSuit), makeCard(parsed.low, secondSuit)];
}

const CHEN_HIGH_CARD = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 10];
const CHEN_GAP_PENALTY = [0, 1, 2, 4, 5];
const QUEEN = 10;

/**
 * Bill Chen's starting hand score: a quick ordering of the 169 classes.
 * Used to give the table agents looser or tighter starting ranges.
 */
export function chenScore(handClass: string): number {
  const parsed = parseHandClass(handClass);
  const highPoints = CHEN_HIGH_CARD[parsed.high] as number;
  if (parsed.pair) return Math.max(5, highPoints * 2);

  const gap = parsed.high - parsed.low - 1;
  let score = highPoints + (parsed.suited ? 2 : 0);
  score -= CHEN_GAP_PENALTY[Math.min(gap, CHEN_GAP_PENALTY.length - 1)] as number;
  if (gap <= 1 && parsed.high < QUEEN) score += 1;
  return Math.ceil(score);
}
