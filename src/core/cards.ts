/** A card is a number from 0 to 51: rank * 4 + suit. */
export type Card = number;

export const RANK_SYMBOLS = '23456789TJQKA';
export const SUIT_SYMBOLS = 'shdc';
export const RANK_COUNT = 13;
export const SUIT_COUNT = 4;
export const DECK_SIZE = RANK_COUNT * SUIT_COUNT;

export const makeCard = (rank: number, suit: number): Card => rank * SUIT_COUNT + suit;
export const rankOf = (card: Card): number => card >> 2;
export const suitOf = (card: Card): number => card & 3;

export function parseCard(text: string): Card {
  const trimmed = text.trim();
  const rank = RANK_SYMBOLS.indexOf(trimmed.charAt(0).toUpperCase());
  const suit = SUIT_SYMBOLS.indexOf(trimmed.charAt(1).toLowerCase());
  if (trimmed.length !== 2 || rank < 0 || suit < 0) {
    throw new Error(`"${text}" is not a card`);
  }
  return makeCard(rank, suit);
}

export function parseCards(text: string): Card[] {
  return text
    .split(/\s+/)
    .filter((part) => part.length > 0)
    .map(parseCard);
}

export function formatCard(card: Card): string {
  return RANK_SYMBOLS.charAt(rankOf(card)) + SUIT_SYMBOLS.charAt(suitOf(card));
}

export function fullDeck(): Card[] {
  return Array.from(Array(DECK_SIZE).keys());
}

/** Returns numbers in [0, 1). */
export type Rng = () => number;

/** Seeded generator (mulberry32) so simulations and tests can be repeated exactly. */
export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shuffles in place and returns the same array. */
export function shuffle(cards: Card[], rng: Rng): Card[] {
  for (let index = cards.length - 1; index > 0; index -= 1) {
    const other = Math.floor(rng() * (index + 1));
    const held = cards[index] as Card;
    cards[index] = cards[other] as Card;
    cards[other] = held;
  }
  return cards;
}
