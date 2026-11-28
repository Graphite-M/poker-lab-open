import { postflopAdvice, type PostflopAction, type PostflopSpot } from '../core/schema';
import { describeSpot } from '../core/spot';
import {
  choiceCosts,
  solverMove,
  type MoveKind,
  type Seat,
  type SolverLibrary,
  type SolverQuestion,
  type SolverStep,
} from '../trainer/solver';

/**
 * What the post-flop schema would do at the questions of the solver drill, and what the solver
 * makes of it. The schema is a simple rule for weak tables; the solver plays a balanced game
 * against a flawless opponent. Where they part is where the schema leaves the most on the table
 * against good players, not a list of mistakes.
 */

const RAISES: readonly MoveKind[] = ['bet', 'raise', 'allin'];

const raisedBy = (steps: readonly SolverStep[], seat: Seat): boolean =>
  steps.some((step) => step.seat === seat && RAISES.includes(step.kind));

/** Who bet the flop, in the lines the drill is built from. */
function betTheFlop(question: SolverQuestion): boolean {
  if (question.flopLine === 'check-bet-call') return question.seat === 1;
  return question.flopLine === 'bet-call' && question.seat === 0;
}

/** The facts of a solver question in the terms the schema reasons in, counted as the table engine counts them. */
export function schemaSpotOf(question: SolverQuestion): PostflopSpot {
  const onTurn = question.history.filter((step) => step.street === 'turn');
  const onRiver = question.history.filter((step) => step.street === 'river');
  const thisStreet = question.street === 'turn' ? onTurn : onRiver;
  const streets = [betTheFlop(question), raisedBy(onTurn, question.seat), raisedBy(onRiver, question.seat)];

  return describeSpot({
    hole: question.hand,
    board: question.board,
    pot: question.pot,
    toCall: question.toCall,
    streetsBet: streets.filter(Boolean).length,
    facingRaise: question.toCall > 0 && raisedBy(thisStreet, question.seat),
    // Both players start the turn with the same stack, so a call that takes all of the hero's
    // chips is a call of an opponent who has none left.
    callEndsBetting: question.toCall > 0 && question.stack <= question.toCall,
  });
}

export interface SchemaCheck {
  spot: PostflopSpot;
  advice: PostflopAction;
  /**
   * The solver's move the advice stands for. Null when the move is possible but the solver
   * practically never makes it there, so the drill has no reliable price for it.
   */
  move: MoveKind | null;
  /** Chips the advice gives up against the best move; null when it has no price. */
  cost: number | null;
  /** The advice costs no more than the drill allows. */
  agrees: boolean;
  /** The solver's own move: of those that cost next to nothing, the one it makes most often. */
  best: MoveKind;
}

/**
 * The solver's move a piece of advice stands for, in order of preference. The solver has one bet
 * size and sometimes only the all-in, which then stands for the schema's bet or raise. A raise
 * against an opponent who is already all-in can only be a call, as in the review of played hands.
 */
function movesFor(advice: PostflopAction, spot: PostflopSpot): MoveKind[] {
  switch (advice) {
    case 'bet':
      return ['bet', 'allin'];
    case 'raise':
      return spot.callEndsBetting ? ['call'] : ['raise', 'allin'];
    case 'call':
    case 'check':
    case 'fold':
      return [advice];
  }
}

export function checkSchema(library: SolverLibrary, question: SolverQuestion): SchemaCheck {
  const spot = schemaSpotOf(question);
  const { action: advice } = postflopAdvice(spot);
  const costs = choiceCosts(question);
  const best = question.choices[solverMove(library, question)];
  if (best === undefined) throw new Error(`question ${question.id} has no best choice`);

  const offered = question.choices.map((choice) => choice.kind);
  const move = movesFor(advice, spot).find((kind) => offered.includes(kind)) ?? null;
  const cost = move === null ? null : (costs[offered.indexOf(move)] ?? null);
  return {
    spot,
    advice,
    move,
    cost,
    agrees: cost !== null && cost <= library.tolerance * question.pot,
    best: best.kind,
  };
}

export interface SchemaSummary {
  key: string;
  questions: number;
  agreed: number;
  /** Misses with a price, and misses where the solver practically never makes the schema's move. */
  priced: number;
  unpriced: number;
  /** Average cost of the priced misses, as a share of the pot and in big blinds. */
  meanCostOfPot: number;
  meanCostBigBlinds: number;
}

/** A question together with what the schema makes of it. */
export interface CheckedQuestion {
  question: SolverQuestion;
  result: SchemaCheck;
}

/** Agreement between the schema and the solver, per group of questions, in order of first appearance. */
export function summarizeSchema(library: SolverLibrary, groupOf: (checked: CheckedQuestion) => string): SchemaSummary[] {
  const groups = new Map<string, SchemaSummary & { potShares: number; bigBlinds: number }>();
  for (const question of library.questions) {
    const result = checkSchema(library, question);
    const key = groupOf({ question, result });
    const group = groups.get(key) ?? {
      key,
      questions: 0,
      agreed: 0,
      priced: 0,
      unpriced: 0,
      meanCostOfPot: 0,
      meanCostBigBlinds: 0,
      potShares: 0,
      bigBlinds: 0,
    };
    groups.set(key, group);

    group.questions += 1;
    if (result.agrees) group.agreed += 1;
    else if (result.cost === null) group.unpriced += 1;
    else {
      group.priced += 1;
      group.potShares += result.cost / question.pot;
      group.bigBlinds += result.cost / library.bigBlind;
    }
  }

  return [...groups.values()].map(({ potShares, bigBlinds, ...summary }) => ({
    ...summary,
    meanCostOfPot: summary.priced === 0 ? 0 : potShares / summary.priced,
    meanCostBigBlinds: summary.priced === 0 ? 0 : bigBlinds / summary.priced,
  }));
}
