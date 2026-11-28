import { RANK_COUNT, rankOf, type Card } from './cards';
import { HandCategory, categoryOf, evaluate } from './evaluate';
import { countOuts } from './odds';

/**
 * The five rows of the post-flop schema:
 * strong (two pair or better), top pair, weak pair, draw, nothing.
 */
export type MadeHand = 'strong' | 'topPair' | 'weakPair' | 'draw' | 'nothing';

const MIN_DRAW_OUTS = 4;

/** Sorts a hand into the schema row it belongs to. Only our own contribution counts. */
export function classifyMadeHand(hero: readonly Card[], board: readonly Card[]): MadeHand {
  if (hero.length !== 2) throw new Error('A hand is exactly two cards');
  if (board.length < 3 || board.length > 5) throw new Error('Classification needs 3 to 5 board cards');

  const boardCounts = new Uint8Array(RANK_COUNT);
  let topBoardRank = 0;
  for (const card of board) {
    const rank = rankOf(card);
    boardCounts[rank] = (boardCounts[rank] as number) + 1;
    if (rank > topBoardRank) topBoardRank = rank;
  }
  const boardCountOf = (rank: number): number => boardCounts[rank] as number;

  const score = evaluate([...hero, ...board]);
  const category = categoryOf(score);
  const playsTheBoard = board.length === 5 && score === evaluate(board);
  const drawOrNothing = (): MadeHand =>
    board.length < 5 && countOuts(hero, board) >= MIN_DRAW_OUTS ? 'draw' : 'nothing';

  if (playsTheBoard) return 'nothing';
  // Four of a kind lying on the board belongs to everyone; our card is only a kicker.
  if (category === HandCategory.Quads && boardCounts.includes(4)) return 'nothing';
  if (category >= HandCategory.Straight) return 'strong';

  const firstRank = rankOf(hero[0] as Card);
  const secondRank = rankOf(hero[1] as Card);
  const pocketPair = firstRank === secondRank;

  if (category === HandCategory.Trips) {
    const holdsPartOfIt = pocketPair ? boardCountOf(firstRank) === 1 : boardCountOf(firstRank) === 2 || boardCountOf(secondRank) === 2;
    return holdsPartOfIt ? 'strong' : drawOrNothing();
  }

  const firstPairs = boardCountOf(firstRank) >= 1;
  const secondPairs = boardCountOf(secondRank) >= 1;
  if (!pocketPair && firstPairs && secondPairs) return 'strong';

  let ownPairRank = -1;
  if (pocketPair) ownPairRank = firstRank;
  else if (firstPairs && secondPairs) ownPairRank = Math.max(firstRank, secondRank);
  else if (firstPairs) ownPairRank = firstRank;
  else if (secondPairs) ownPairRank = secondRank;

  if (ownPairRank < 0) return drawOrNothing();
  return ownPairRank >= topBoardRank ? 'topPair' : 'weakPair';
}
