import type { Rng } from '../core/cards';
import { estimateEquity } from '../core/equity';
import { chenScore, handClassOf } from '../core/hands';
import { callPrice } from '../core/odds';
import {
  openRaiseSize,
  openSeatFor,
  postflopAdvice,
  preflopAdvice,
  reraiseSize,
  type OpenSeat,
} from '../core/schema';
import { describeSpot } from '../core/spot';
import type { DecisionView, LegalActions, PlayerAction } from './engine';

export type StyleId = 'rock' | 'station' | 'maniac' | 'solid';
export type BotId = 'schema' | StyleId;

/**
 * Knobs that turn one decision routine into different kinds of opponent.
 * Starting hands are measured with the Chen score, post-flop hands by their
 * chance of beating random cards.
 */
export interface StyleProfile {
  /** Lowest Chen score played in an unraised pot, by seat. */
  enter: Record<OpenSeat, number>;
  /** How often an entry is a raise rather than a call. */
  raiseEntry: number;
  /** Lowest Chen score that calls a raise. */
  callRaise: number;
  /** Lowest Chen score that reraises. */
  reraise: number;
  /** Lowest Chen score that continues against a reraise. */
  callReraise: number;
  /** Winning chance needed to bet when checked to. */
  valueThreshold: number;
  /** Winning chance needed to raise a bet. */
  raiseThreshold: number;
  /** Winning chance needed above the price of a call. Negative means calling too much. */
  callMargin: number;
  /** How often a weak hand bets anyway. */
  bluff: number;
  /** Bet size as a share of the pot. */
  betSize: number;
}

export type StyleBot = { id: StyleId; kind: 'style'; profile: StyleProfile };
export type Bot = { id: 'schema'; kind: 'schema' } | StyleBot;

/** Wraps a StyleProfile into a Bot that runs through the shared style decision routine. */
export function styleBot(profile: StyleProfile, id: StyleId = 'solid'): StyleBot {
  return { id, kind: 'style', profile };
}

export const BOTS: { schema: { id: 'schema'; kind: 'schema' }; rock: StyleBot; station: StyleBot; maniac: StyleBot; solid: StyleBot } = {
  /** Plays the two schemas of this lab exactly. The yardstick in the arena. */
  schema: { id: 'schema', kind: 'schema' },
  /** Plays few hands and only bets when strong. */
  rock: {
    id: 'rock',
    kind: 'style',
    profile: {
      enter: { early: 9, middle: 8, late: 8 },
      raiseEntry: 0.7,
      callRaise: 10,
      reraise: 14,
      callReraise: 14,
      valueThreshold: 0.78,
      raiseThreshold: 0.9,
      callMargin: 0.22,
      bluff: 0.02,
      betSize: 0.5,
    },
  },
  /** Plays most hands, calls far too often, rarely raises. The typical low-stakes opponent. */
  station: {
    id: 'station',
    kind: 'style',
    profile: {
      enter: { early: 4, middle: 4, late: 3 },
      raiseEntry: 0.1,
      callRaise: 5,
      reraise: 16,
      callReraise: 12,
      valueThreshold: 0.8,
      raiseThreshold: 0.93,
      callMargin: -0.05,
      bluff: 0.02,
      betSize: 0.5,
    },
  },
  /** Plays many hands and bets or raises with most of them. */
  maniac: {
    id: 'maniac',
    kind: 'style',
    profile: {
      enter: { early: 6, middle: 5, late: 4 },
      raiseEntry: 0.9,
      callRaise: 6,
      reraise: 10,
      callReraise: 11,
      valueThreshold: 0.6,
      raiseThreshold: 0.8,
      callMargin: 0.05,
      bluff: 0.35,
      betSize: 0.75,
    },
  },
  /** Selective and aggressive: the hardest of the four to beat. */
  solid: {
    id: 'solid',
    kind: 'style',
    profile: {
      enter: { early: 8, middle: 7, late: 6 },
      raiseEntry: 1,
      callRaise: 8,
      reraise: 12,
      callReraise: 12,
      valueThreshold: 0.7,
      raiseThreshold: 0.88,
      callMargin: 0.15,
      bluff: 0.12,
      betSize: 0.66,
    },
  },
};

const PREMIUM_SCORE = 16;
const EQUITY_SAMPLES = 80;
const OVERBET_CAUTION = 0.1;
const BLUFF_RAISE_SHARE = 0.3;
const STACK_SHARE_TOO_PRICEY = 3;

const passive = (legal: LegalActions): PlayerAction => (legal.canCheck ? { type: 'check' } : { type: 'fold' });
const callOrCheck = (legal: LegalActions): PlayerAction => (legal.callAmount > 0 ? { type: 'call' } : { type: 'check' });

/** Bets or raises towards the target, kept inside the legal range. Calls or checks when raising is closed. */
function aggressive(view: DecisionView, target: number): PlayerAction {
  const { legal } = view;
  if (!legal.canRaise) return callOrCheck(legal);
  const to = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, Math.round(target)));
  return { type: view.currentBet === 0 ? 'bet' : 'raise', to };
}

function schemaPreflop(view: DecisionView): PlayerAction {
  const advice = preflopAdvice(handClassOf(view.hole[0], view.hole[1]), view.position, view.situation);
  if (advice === 'call') return callOrCheck(view.legal);
  if (advice !== 'raise') return passive(view.legal);
  if (view.situation === 'facingReraise') return aggressive(view, view.legal.maxRaiseTo);
  if (view.situation === 'facingRaise') return aggressive(view, reraiseSize(view.currentBet));
  return aggressive(view, openRaiseSize(view.bigBlind, view.callers));
}

function schemaPostflop(view: DecisionView): PlayerAction {
  const advice = postflopAdvice(
    describeSpot({
      hole: view.hole,
      board: view.board,
      pot: view.pot,
      toCall: view.toCall,
      streetsBet: view.streetsBet,
      facingRaise: view.facingRaise,
      callEndsBetting: view.callEndsBetting,
    }),
  );
  switch (advice.action) {
    case 'bet':
      return aggressive(view, view.pot * (advice.potFraction ?? 1));
    case 'raise':
      return aggressive(view, reraiseSize(view.currentBet));
    case 'call':
      return callOrCheck(view.legal);
    case 'check':
    case 'fold':
      return passive(view.legal);
  }
}

/**
 * The three kinds of move a style agent can make. Bet sizes follow from the profile; the model
 * of a player is the chance of each kind of move, which is what the twin benchmark scores.
 */
export interface MoveOdds {
  /** Fold, or check when checking is free. */
  passiveOrFold: 'fold' | 'check';
  fold: number;
  /** Check or call. */
  passive: number;
  /** Bet or raise (a call or check when raising is closed). */
  aggressive: number;
  /** Size of a bet or raise, as the street total. */
  target: number;
}

function odds(view: DecisionView, aggressive: number, passive: number, target: number): MoveOdds {
  // When raising is closed an aggressive choice becomes a call or a check.
  const raise = view.legal.canRaise ? aggressive : 0;
  const keep = view.legal.canRaise ? passive : passive + aggressive;
  return {
    passiveOrFold: view.legal.canCheck ? 'check' : 'fold',
    fold: Math.max(0, 1 - raise - keep),
    passive: keep,
    aggressive: raise,
    target,
  };
}

function preflopOdds(profile: StyleProfile, view: DecisionView): MoveOdds {
  const score = chenScore(handClassOf(view.hole[0], view.hole[1]));
  const { legal } = view;
  if (view.situation === 'facingReraise') {
    if (score >= PREMIUM_SCORE) return odds(view, 1, 0, legal.maxRaiseTo);
    return odds(view, 0, score >= profile.callReraise ? 1 : 0, 0);
  }
  if (view.situation === 'facingRaise') {
    if (score >= profile.reraise) return odds(view, 1, 0, reraiseSize(view.currentBet));
    const tooPricey = view.toCall * STACK_SHARE_TOO_PRICEY > view.stack;
    return odds(view, 0, score >= profile.callRaise && !tooPricey ? 1 : 0, 0);
  }
  const target = openRaiseSize(view.bigBlind, view.callers);
  if (score < profile.enter[openSeatFor(view.position)]) return odds(view, 0, legal.canCheck ? 1 : 0, target);
  if (score >= profile.reraise) return odds(view, 1, 0, target);
  return odds(view, profile.raiseEntry, 1 - profile.raiseEntry, target);
}

/** Chance of beating one random hand, scaled down for every extra opponent. */
export function handStrength(view: DecisionView, rng: Rng, samples = EQUITY_SAMPLES): number {
  const againstOne = estimateEquity({
    hero: view.hole,
    board: view.board,
    knownOpponents: [],
    randomOpponents: 1,
    iterations: samples,
    rng,
  }).equity;
  return againstOne ** Math.max(1, view.opponents);
}

/** Deal every live hand from one deck, keeping the evaluator budget close to heads-up play. */
export function multiwayHandStrength(view: DecisionView, rng: Rng): number {
  const opponents = view.opponents;
  return estimateEquity({
    hero: view.hole,
    board: view.board,
    knownOpponents: [],
    randomOpponents: opponents,
    iterations: Math.floor(2 * EQUITY_SAMPLES / (opponents + 1)),
    rng,
  }).equity;
}

function postflopOdds(profile: StyleProfile, view: DecisionView, strength: number): MoveOdds {
  if (view.legal.canCheck) {
    const bets = strength >= profile.valueThreshold ? 1 : profile.bluff;
    return odds(view, bets, 1 - bets, view.pot * profile.betSize);
  }
  const raiseTarget = reraiseSize(view.currentBet);
  if (strength >= profile.raiseThreshold) return odds(view, 1, 0, raiseTarget);
  const potBeforeBet = view.pot - view.toCall;
  const caution = view.toCall > potBeforeBet ? OVERBET_CAUTION : 0;
  if (strength >= callPrice(view.pot, view.toCall) + profile.callMargin + caution) return odds(view, 0, 1, 0);
  return odds(view, profile.bluff * BLUFF_RAISE_SHARE, 0, raiseTarget);
}

/**
 * How likely a style agent is to fold, check or call, or bet or raise here. Before the flop the
 * hand's strength is not needed; after the flop pass the hand strength from `handStrength`.
 */
export function styleMoveOdds(profile: StyleProfile, view: DecisionView, strength: number): MoveOdds {
  return view.street === 'preflop' ? preflopOdds(profile, view) : postflopOdds(profile, view, strength);
}

/** Draws one move from the odds; a sure choice draws no random number. */
function pickMove(view: DecisionView, moveOdds: MoveOdds, rng: Rng): PlayerAction {
  const { legal } = view;
  const passiveMove = callOrCheck(legal);
  const foldMove: PlayerAction = moveOdds.passiveOrFold === 'check' ? { type: 'check' } : { type: 'fold' };
  if (moveOdds.aggressive >= 1) return aggressive(view, moveOdds.target);
  if (moveOdds.passive >= 1) return passiveMove;
  if (moveOdds.fold >= 1) return foldMove;
  const draw = rng();
  if (draw < moveOdds.aggressive) return aggressive(view, moveOdds.target);
  return draw < moveOdds.aggressive + moveOdds.passive ? passiveMove : foldMove;
}

/** Chooses a legal action for the seat whose turn it is. */
export function decide(bot: Bot, view: DecisionView, rng: Rng, estimateStrength = handStrength): PlayerAction {
  const preflop = view.street === 'preflop';
  if (bot.kind === 'schema') return preflop ? schemaPreflop(view) : schemaPostflop(view);
  const strength = preflop ? 0 : estimateStrength(view, rng);
  return pickMove(view, styleMoveOdds(bot.profile, view, strength), rng);
}
