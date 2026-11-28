import { formatCard, fullDeck, shuffle, type Card, type Rng } from '../core/cards';
import { postflopAdvice, type PostflopSpot } from '../core/schema';
import { describeSpot, type SpotInput } from '../core/spot';
import type { SolverLibrary } from '../trainer/solver';
import { schemaSpotOf } from './schemaVsSolver';

/**
 * Synthetic positions and the strategy plan's expected action. The fixtures are regenerated
 * from the original practice library and independently dealt random turn and river cards.
 *
 * A row is [hand, board, pot, toCall, streetsBet, facingRaise, callEndsBetting, made, outs, advice].
 */
export type SchemaCase = [string, string, number, number, number, 0 | 1, 0 | 1, string, number, string];

const POTS = [55, 91, 111, 200, 400, 664, 1464];
const BET_SHARES = [0.2, 0.25, 1 / 3, 0.5, 0.66, 1, 2];

const cardsText = (cards: readonly Card[]): string => cards.map(formatCard).join('');

function caseOf(hole: readonly Card[], board: readonly Card[], spot: PostflopSpot): SchemaCase {
  return [
    cardsText(hole),
    cardsText(board),
    spot.potBeforeCall,
    spot.toCall,
    spot.streetsBet,
    spot.facingRaise ? 1 : 0,
    spot.callEndsBetting ? 1 : 0,
    spot.made,
    spot.outs,
    postflopAdvice(spot).action,
  ];
}

function randomCase(rng: Rng): SchemaCase {
  const pick = <Item>(items: readonly Item[]): Item => items[Math.floor(rng() * items.length)] as Item;
  const cards = shuffle(fullDeck(), rng);
  const hole = cards.slice(0, 2);
  const board = cards.slice(2, 2 + pick([4, 5]));
  const pot = pick(POTS);
  const toCall = rng() < 0.45 ? 0 : Math.round(pot * pick(BET_SHARES));
  const input: SpotInput = {
    hole,
    board,
    pot: pot + toCall,
    toCall,
    streetsBet: pick([0, 1, 2, 3]),
    facingRaise: toCall > 0 && rng() < 0.3,
    callEndsBetting: toCall > 0 && rng() < 0.2,
  };
  return caseOf(hole, board, describeSpot(input));
}

/** Every question of the solver drill, then `randomCount` random turn and river spots. */
export function buildSchemaCases(library: SolverLibrary, rng: Rng, randomCount: number): SchemaCase[] {
  const fromQuestions = library.questions.map((question) => caseOf(question.hand, question.board, schemaSpotOf(question)));
  return [...fromQuestions, ...Array.from({ length: randomCount }, () => randomCase(rng))];
}

export const SCHEMA_CASES_PATH = 'data/schema-cases.json';
export const SCHEMA_CASES_SEED = 20261123;
export const SCHEMA_CASES_RANDOM = 2600;

/** The file exactly as it is written: one case per line, so a change shows up as a small diff. */
export function schemaCasesFile(cases: readonly SchemaCase[]): string {
  return `[\n${cases.map((row) => JSON.stringify(row)).join(',\n')}\n]\n`;
}
