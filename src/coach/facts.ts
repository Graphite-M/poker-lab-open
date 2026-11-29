import { leakOf, type LeakId } from '../analysis/analyze';
import { Ledger } from '../analysis/ledger';
import { replayHero, type HeroDecision } from '../analysis/replay';
import { createRng, type Card } from '../core/cards';
import { handClassOf } from '../core/hands';
import { callPrice } from '../core/odds';
import { anyTwoCards, equityAgainstRanges } from '../core/ranges';
import { VALUE_BET_FRACTION, openRaiseSize, postflopRule, reraiseSize, type PostflopReason, type PreflopSituation } from '../core/schema';
import type { ActionType, Street } from '../game/engine';
import type { HandRecord } from '../game/record';
import { bluffLevelFor, type AdaptationSummary, type HeroTendencies } from '../game/adaptive';
import { likelyHands, type ActingOrder, type OddsBasis } from './likelyHands';
import { riverBreakEvenCallAmountChips, riverCallValueChips } from './riverPrice';
import {
  CHIPS_PER_BB,
  MADE_NAME,
  MADE_RULE,
  POSITION_NAME,
  PREFLOP_RULE,
  cardsSymbol,
  handClassName,
} from '../text/en';

/**
 * The deterministic half of the coach. Everything a language model may say about a hand is
 * computed here first, from the hand record alone: cards, pot, price, chance to win, what the
 * lab's plan does there and a rough chip cost. The model only puts these facts into words, and
 * the verifier checks its words against them.
 *
 * The chance to win is measured against the opponents' likely hands (`likelyHands.ts`): the chart hands
 * of a raiser, the betting part of a bettor's hands, random cards only where nobody has shown strength.
 * Each decision also keeps the number the plan's own rule used (a draw's odds, a price limit), so the
 * screen can show the comparison the plan made rather than one it did not make.
 *
 * Privacy: no seat name, hand id or time ever enters the facts. Opponents are counted, never named,
 * so an imported hand cannot leak who was at the table.
 */

export type HandKind = 'table' | 'imported';

/** The lab's plan, by the action word it uses. */
export type PlanAction = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export interface DecisionFact {
  /** Order of the decision among the player's decisions in this hand, from 1. */
  step: number;
  street: Street;
  /** The preflop situation that selects the chart row. Null after the flop. */
  preflopSituation?: PreflopSituation | null;
  /** Community cards at the decision, written with suit symbols; empty before the flop. */
  board: string;
  /** What the player held, in words: "Ace-king, same suit" before the flop, "top pair" after. */
  holding: string;
  potChips: number;
  toCallChips: number;
  /**
   * Share of the pot after a call that the call costs, in whole percent; null with nothing to call, and
   * before the flop when nobody has raised (the chart decides there, not a price).
   */
  callPricePct: number | null;
  /** Chance to win at a showdown against the opponents' likely hands (`oddsBasis`), in whole percent. */
  winChancePct: number;
  /** Who the chance to win is measured against. */
  oddsBasis: OddsBasis;
  /** Whether the chance to win and the call price point the same way as the plan; null with nothing to call. */
  oddsAgreeWithPlan: boolean | null;
  /** Where the player acts after the flop: against everyone still in, or before the flop against the raiser. */
  actingOrder: ActingOrder | null;
  /** What decided the plan: the starting-hand chart before the flop, after it the holding, a draw's odds or a price limit. */
  decidedBy: 'chart' | PostflopReason;
  /** A draw's chance to complete by the rule of 2 and 4, in whole percent, when that decided the plan; null otherwise. */
  drawChancePct: number | null;
  /** The highest call price the plan calls with this holding, in whole percent, when that limit decided the plan; null otherwise. */
  priceLimitPct: number | null;
  opponentsLeft: number;
  played: ActionType;
  plan: PlanAction;
  matched: boolean;
  /** The plan's rule for this kind of decision, in plain English. */
  rule: string;
  /** The kind of mistake, when the decision differed from the plan; the lesson is built from it. */
  leak: LeakId | null;
  /**
   * Estimated cost relative to the plan for an exact call-versus-fold difference after the flop.
   * Uses the estimated showdown share against the modeled range and assumes no further betting.
   * Null when that conditional estimate does not support the plan or the actions cannot be compared.
   */
  chipCost: number | null;
  /**
   * A locally checked river price counterfactual. The theoretical break-even price must fall within
   * this spot's legal stack interval; the alternate bet is a legal chip size and clears rounding noise.
   */
  riverPriceExercise?: RiverPriceExercise | null;
  /**
   * For a decision that differed from the plan: how many chips went in differently from what the plan's
   * action would have put in (more, or fewer). The size of the choice, not a loss; null for a matched decision.
   */
  chipsAtStake: number | null;
}

export interface RiverPriceExercise {
  testBetChips: number;
  breakEvenCallChips: number;
  callValueChips: number;
  correctAction: 'call' | 'fold';
}

export interface AgentReadFact {
  tag: string;
  explanation: string;
  handsWatched: number;
  foldedAfterFlop: { times: number; chances: number };
  foldedBeforeFlop: { times: number; chances: number };
  aggressiveAfterFlop: { times: number; chances: number };
}

export interface HandFacts {
  kind: HandKind;
  cards: string;
  startingHand: string;
  seat: string;
  resultChips: number;
  decisions: DecisionFact[];
  mistakes: number;
  agentRead: AgentReadFact | null;
}

export interface HandFactsOptions {
  kind: HandKind;
  /** How the table agents read the player when the hand ended; only for table hands with adaptation on. */
  agentRead?: { summary: AdaptationSummary; tendencies: HeroTendencies } | null;
  /**
   * The read saved with an earlier answer for this hand. When given (null included) it replaces
   * `agentRead`, so a hand reopened in Hand Replay gets the same facts, and the same saved answer,
   * as it had at the table.
   */
  savedRead?: AgentReadFact | null;
  /** Monte Carlo deals per decision. Seeded from the hand, so the same hand always gives the same facts. */
  iterations?: number;
}

const DEFAULT_ITERATIONS = 2000;
const BOARD_SIZE: Record<Exclude<Street, 'preflop'>, number> = { flop: 3, turn: 4, river: 5 };

/** Chips as the lab shows them: one big blind is ten chips, rounded to a tenth. */
export function toChips(amount: number, bigBlind: number): number {
  const chips = Math.round((amount / bigBlind) * CHIPS_PER_BB * 10) / 10;
  return Object.is(chips, -0) ? 0 : chips;
}

/** A stable 32-bit seed from a string (FNV-1a), so equity samples repeat for the same hand. */
export function seedFrom(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const planOf = (decision: HeroDecision): PlanAction => decision.advice;

const continues = (action: string): boolean => action === 'call' || action === 'raise' || action === 'bet';

interface TableState {
  pot: number;
  opponentsLeft: number;
  opponentsWithChips: number;
  /** The sole live opponent's chips behind before the action, when heads-up. */
  opponentStack: number | null;
  /** What the player had already put in on this street, and still had behind. */
  heroStreetBet: number;
  heroStack: number;
  /** The highest bet on this street. */
  currentBet: number;
}

/** Pot, opponents still in and the player's chips, just before each action of the record. */
function tableStateBefore(record: HandRecord): TableState[] {
  const ledger = new Ledger(record);
  return record.actions.map((action) => {
    ledger.enter(action.street);
    const liveOpponents = Array.from(record.seats.keys()).filter(
      (index) => index !== record.heroSeat && !(ledger.folded[index] ?? false),
    );
    const state: TableState = {
      pot: ledger.pot,
      opponentsLeft: liveOpponents.length,
      opponentsWithChips: liveOpponents.filter((index) => (ledger.stacks[index] ?? 0) > 0).length,
      opponentStack: liveOpponents.length === 1 ? (ledger.stacks[liveOpponents[0] as number] ?? 0) : null,
      heroStreetBet: ledger.streetBets[record.heroSeat] ?? 0,
      heroStack: ledger.stacks[record.heroSeat] ?? 0,
      currentBet: Math.max(0, ...ledger.streetBets),
    };
    ledger.apply(action);
    return state;
  });
}

/**
 * Chips the plan's action would have put in at this decision: nothing for a fold or a check, the call,
 * a bet of two thirds of the pot, a raise to three big blinds when nobody has raised and to three times
 * the bet otherwise; never more than the player had.
 */
function planChips(decision: HeroDecision, state: TableState, pot: number, toCall: number, bigBlind: number): number {
  const plan = planOf(decision);
  let amount = 0;
  if (plan === 'call') amount = toCall;
  else if (plan === 'bet') amount = Math.round(VALUE_BET_FRACTION * pot);
  else if (plan === 'raise') {
    const unopened = decision.street === 'preflop' && (decision.situation === 'unopened' || decision.situation === 'limped');
    amount = (unopened ? openRaiseSize(bigBlind, 0) : reraiseSize(state.currentBet)) - state.heroStreetBet;
  }
  return Math.max(0, Math.min(amount, state.heroStack));
}

function chipCostOf(decision: HeroDecision, winShare: number, pot: number, toCall: number): number | null {
  if (decision.street === 'preflop' || decision.followsSchema || toCall <= 0) return null;
  const plan = planOf(decision);
  const exactCallFoldDifference =
    (decision.action === 'fold' && plan === 'call') ||
    (decision.action === 'call' && plan === 'fold');
  if (!exactCallFoldDifference) return null;
  // This counterfactual assumes a call reaches showdown without any more bets.
  const callValue = winShare * (pot + toCall) - toCall;
  if (plan === 'call' && callValue > 0) return callValue;
  if (plan === 'fold' && callValue < 0) return -callValue;
  return null;
}

function riverPriceExerciseFor(
  decision: HeroDecision,
  record: HandRecord,
  state: TableState,
  opponentsLeft: number,
  oddsBasis: OddsBasis,
  winChancePct: number,
  pot: number,
  toCall: number,
  chips: (amount: number) => number,
  bigBlind: number,
): RiverPriceExercise | null {
  if (
    decision.street !== 'river' || toCall <= 0 || opponentsLeft !== 1 || state.opponentsWithChips !== 1 ||
    state.heroStreetBet !== 0 || state.heroStack <= toCall || state.opponentStack === null ||
    decision.actionIndex <= 0 || !Number.isFinite(winChancePct)
  ) return null;

  const lastAction = record.actions[decision.actionIndex - 1];
  if (
    lastAction === undefined || lastAction.street !== 'river' || lastAction.seat === record.heroSeat ||
    lastAction.type !== 'bet'
  ) return null;

  const basis = oddsBasis;
  if (basis.kind !== 'bet' || !basis.river || basis.others !== 0) return null;

  // Match the whole-percent share displayed to the learner, then express the break-even call
  // amount in the same displayed chip units as the lesson.
  const share = Math.round(winChancePct) / 100;
  if (share <= 0 || share >= 0.45) return null;
  const potBeforeBetChips = chips(pot - toCall);
  const currentBetChips = chips(toCall);
  if (potBeforeBetChips <= 0 || currentBetChips <= 0) return null;

  const breakEvenCallChips = riverBreakEvenCallAmountChips(potBeforeBetChips, share * 100);
  if (breakEvenCallChips === null) return null;

  // The theoretical threshold must fall inside the price interval this table could legally reach.
  // The alternate bet itself is then quantized to a legal whole-chip opening bet below.
  const minBetChips = chips(bigBlind);
  const effectiveMaxBetChips = chips(Math.min(state.heroStack, state.opponentStack + toCall));
  if (breakEvenCallChips < minBetChips || breakEvenCallChips > effectiveMaxBetChips) return null;

  // Keep the theoretical threshold inside the legal range, and test a legal size below the recorded
  // bet on either side of that threshold. The threshold may be fractional even when table bets are whole chips.
  const quantum = 10 / bigBlind;
  const delta = Math.max(quantum, Math.round((breakEvenCallChips * 0.12) / quantum) * quantum);
  const roundLegalAmount = (target: number, round: 'down' | 'up'): number => {
    const raw = target / quantum;
    const whole = round === 'down' ? Math.floor(raw + 1e-9) : Math.ceil(raw - 1e-9);
    return chips(whole);
  };
  const candidates = [
    roundLegalAmount(breakEvenCallChips - delta, 'down'),
    roundLegalAmount(breakEvenCallChips + delta, 'up'),
  ].filter((candidate, index, all) =>
    candidate >= minBetChips && candidate <= effectiveMaxBetChips && candidate < currentBetChips &&
    Math.abs(candidate - breakEvenCallChips) >= quantum && all.indexOf(candidate) === index,
  );
  const withValue = candidates.map((testBetChips) => {
    const callValueChips = riverCallValueChips(potBeforeBetChips, testBetChips, share * 100);
    return { testBetChips, callValueChips, correctAction: callValueChips > 0 ? 'call' as const : 'fold' as const };
  }).filter((candidate) => Math.abs(candidate.callValueChips) >= quantum);
  if (withValue.length === 0) return null;

  // Stable per hand and decision, so repeated coaching never changes the exercise.
  const chosen = withValue[seedFrom(`${record.id}:${String(decision.actionIndex)}:river-price`) % withValue.length];
  if (chosen === undefined) return null;
  return { ...chosen, breakEvenCallChips };
}

/** Builds the facts of one finished hand. Never throws on a valid record. */
export function buildHandFacts(record: HandRecord, options: HandFactsOptions): HandFacts {
  const iterations = options.iterations ?? DEFAULT_ITERATIONS;
  const decisions = replayHero(record);
  const before = tableStateBefore(record);
  const heroCards: [Card, Card] = record.heroCards;
  const chips = (amount: number): number => toChips(amount, record.bigBlind);
  const agentRead = options.savedRead !== undefined ? options.savedRead : agentReadFact(options.agentRead ?? null);
  const bluffs = bluffLevelFor(agentRead?.tag ?? null);

  const facts: DecisionFact[] = decisions.map((decision, index) => {
    const state = before[decision.actionIndex] ?? { pot: 0, opponentsLeft: 1, opponentsWithChips: 0, opponentStack: null, heroStreetBet: 0, heroStack: 0, currentBet: 0 };
    const opponentsLeft = Math.max(1, state.opponentsLeft);
    const board = decision.street === 'preflop' ? [] : record.board.slice(0, BOARD_SIZE[decision.street]);
    const toCall = decision.street === 'preflop' ? decision.toCall : decision.spot.toCall;
    const pot = decision.street === 'preflop' ? state.pot : decision.spot.potBeforeCall;
    const likely = likelyHands({ record, actionIndex: decision.actionIndex, street: decision.street, board, toCall, bluffs });
    const rng = createRng(seedFrom(`${record.id}:${String(decision.actionIndex)}`));
    const likelyEquity = equityAgainstRanges({ hero: heroCards, board, opponents: likely.ranges, iterations, rng });
    // A range that no hand fits (the cards known rule all of it out) falls back to random cards, and says so.
    const equity =
      likelyEquity ?? equityAgainstRanges({ hero: heroCards, board, opponents: likely.ranges.map(() => anyTwoCards()), iterations, rng }) ?? 0;
    const oddsBasis: OddsBasis = likelyEquity === null ? { kind: 'random' } : likely.basis;
    const cost = chipCostOf(decision, equity, pot, toCall);
    const rule = decision.street === 'preflop' ? null : postflopRule(decision.spot);
    const winChancePct = Math.round(equity * 100);
    const riverPriceExercise = riverPriceExerciseFor(
      decision,
      record,
      state,
      opponentsLeft,
      oddsBasis,
      winChancePct,
      pot,
      toCall,
      chips,
      record.bigBlind,
    );
    // Before the flop with no raise yet, the chart decides by seat and hand: there is no call to price.
    const priced = toCall > 0 && (decision.street !== 'preflop' || decision.situation === 'facingRaise' || decision.situation === 'facingReraise');
    const callPricePct = priced ? Math.round(callPrice(pot, toCall) * 100) : null;
    const plan = planOf(decision);
    return {
      step: index + 1,
      street: decision.street,
      preflopSituation: decision.street === 'preflop' ? decision.situation : null,
      board: cardsSymbol(board),
      holding:
        decision.street === 'preflop'
          ? handClassName(decision.handClass)
          : MADE_NAME[decision.spot.made].toLowerCase(),
      potChips: chips(pot),
      toCallChips: chips(toCall),
      callPricePct,
      winChancePct,
      oddsBasis,
      oddsAgreeWithPlan: callPricePct === null ? null : (winChancePct > callPricePct) === continues(plan),
      actingOrder: likely.order,
      decidedBy: rule === null ? 'chart' : rule.decidedBy,
      drawChancePct: rule?.drawChance == null ? null : Math.round(rule.drawChance * 100),
      priceLimitPct: rule?.priceLimit == null ? null : Math.round(rule.priceLimit * 100),
      opponentsLeft,
      played: decision.action,
      plan,
      matched: decision.followsSchema,
      rule: decision.street === 'preflop' ? PREFLOP_RULE[decision.situation] : MADE_RULE[decision.spot.made],
      leak: leakOf(decision),
      chipCost: cost === null ? null : Math.round(chips(cost)),
      riverPriceExercise,
      chipsAtStake: decision.followsSchema
        ? null
        : Math.round(chips(Math.abs((record.actions[decision.actionIndex]?.amount ?? 0) - planChips(decision, state, pot, toCall, record.bigBlind)))),
    };
  });

  const seat = record.seats[record.heroSeat];
  return {
    kind: options.kind,
    cards: cardsSymbol(heroCards),
    startingHand: handClassName(handClassOf(heroCards[0], heroCards[1])),
    seat: seat === undefined ? '' : POSITION_NAME[seat.position],
    resultChips: chips(record.heroNet),
    decisions: facts,
    mistakes: facts.filter((fact) => !fact.matched).length,
    agentRead,
  };
}

/** The agents' read as a plain fact, or null when they have no clear read yet. */
export function agentReadFact(read: { summary: AdaptationSummary; tendencies: HeroTendencies } | null): AgentReadFact | null {
  if (read === null || read.summary.tag === null || read.summary.explanation === null) return null;
  return {
    tag: read.summary.tag,
    explanation: read.summary.explanation,
    handsWatched: read.tendencies.handsTracked,
    foldedAfterFlop: { times: read.tendencies.heroFoldPost, chances: read.tendencies.heroFaceBetPost },
    foldedBeforeFlop: { times: read.tendencies.heroFoldPre, chances: read.tendencies.heroFaceRaisePre },
    aggressiveAfterFlop: { times: read.tendencies.heroBetRaisePost, chances: read.tendencies.heroActPost },
  };
}

/** Sort by estimated cost only when every difference has the same call-versus-fold estimate. */
export function mistakesForReview(facts: HandFacts): DecisionFact[] {
  const mistakes = facts.decisions.filter((fact) => !fact.matched);
  if (!mistakes.every((fact) => fact.chipCost !== null)) return mistakes.sort((a, b) => a.step - b.step);
  return mistakes.sort((a, b) => (b.chipCost ?? 0) - (a.chipCost ?? 0) || a.step - b.step);
}
