import { DECK_SIZE, type Card } from './cards';
import { HandCategory, categoryOf, evaluate } from './evaluate';

/**
 * Price of a call as a share of the pot after the call.
 * `potBeforeCall` already includes the bet we are facing.
 */
export function callPrice(potBeforeCall: number, toCall: number): number {
  if (toCall <= 0) return 0;
  return toCall / (potBeforeCall + toCall);
}

/** Quick estimate in percent: outs times 2 with one card to come, times 4 with two. */
export function ruleOfTwoAndFour(outs: number, cardsToCome: 1 | 2): number {
  return outs * (cardsToCome === 2 ? 4 : 2);
}

const completesDraw = (category: HandCategory): boolean =>
  category === HandCategory.Straight || category === HandCategory.Flush || category === HandCategory.StraightFlush;

/**
 * Cards that would complete a straight or a flush on the next street.
 * Empty before the flop, on the river, and when the hand is already a straight or better.
 */
export function listOuts(hero: readonly Card[], board: readonly Card[]): Card[] {
  if (hero.length !== 2 || (board.length !== 3 && board.length !== 4)) return [];
  const seen = new Set<Card>([...hero, ...board]);
  if (categoryOf(evaluate([...hero, ...board])) >= HandCategory.Straight) return [];

  const outs: Card[] = [];
  for (let card = 0; card < DECK_SIZE; card += 1) {
    if (seen.has(card)) continue;
    const next = evaluate([...hero, ...board, card]);
    if (!completesDraw(categoryOf(next))) continue;
    // A card that completes the same hand on the board alone helps everyone, not us.
    if (board.length === 4 && next <= evaluate([...board, card])) continue;
    outs.push(card);
  }
  return outs;
}

export function countOuts(hero: readonly Card[], board: readonly Card[]): number {
  return listOuts(hero, board).length;
}
