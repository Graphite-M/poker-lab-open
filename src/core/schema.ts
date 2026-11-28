import type { MadeHand } from './madeHand';
import { callPrice, ruleOfTwoAndFour } from './odds';
import type { PositionGroup } from './positions';

/**
 * The two decision schemas the whole lab is built around.
 * Schema 1 covers the betting before the community cards, schema 2 the betting after.
 * The trainer grades against them, the coach compares sparring decisions with them,
 * and the analyser reports where saved hands depart from them.
 */

// ---------------------------------------------------------------------------
// Schema 1: before the community cards
// ---------------------------------------------------------------------------

export type OpenSeat = 'early' | 'middle' | 'late';
export type PreflopSituation = 'unopened' | 'limped' | 'facingRaise' | 'facingReraise';
export type PreflopAction = 'fold' | 'check' | 'call' | 'raise';

const EARLY = ['AA', 'KK', 'QQ', 'JJ', 'TT', '99', '88', '77', 'AKs', 'AKo', 'AQs', 'AQo', 'AJs', 'KQs'];
const MIDDLE_ADDS = ['66', '55', 'AJo', 'KQo', 'ATs', 'KJs', 'QJs', 'JTs'];
const LATE_ADDS = [
  '44', '33', '22',
  'A9s', 'A8s', 'A7s', 'A6s', 'A5s', 'A4s', 'A3s', 'A2s',
  'ATo', 'KJo', 'QJo', 'KTo', 'KTs',
];

const OPEN_RANGES: Record<OpenSeat, ReadonlySet<string>> = {
  early: new Set(EARLY),
  middle: new Set([...EARLY, ...MIDDLE_ADDS]),
  late: new Set([...EARLY, ...MIDDLE_ADDS, ...LATE_ADDS]),
};

/** Against a raise: the hands the chart re-raises with, and the hands it calls with. */
export const RERAISE_HANDS: ReadonlySet<string> = new Set(['AA', 'KK', 'QQ', 'AKs', 'AKo']);
export const CALL_RAISE_HANDS: ReadonlySet<string> = new Set(['JJ', 'TT', 'AQs', 'AQo', 'AJs', 'KQs']);
/** Against a re-raise: the hands the chart raises again with, and the hands it calls with. */
export const FOUR_BET_HANDS: ReadonlySet<string> = new Set(['AA', 'KK']);
export const CALL_RERAISE_HANDS: ReadonlySet<string> = new Set(['QQ', 'AKs', 'AKo']);

/** The seat whose opening range a position uses. The blinds borrow from the table rows. */
export function openSeatFor(position: PositionGroup): OpenSeat {
  if (position === 'sb') return 'middle';
  if (position === 'bb') return 'early';
  return position;
}

export function openRange(seat: OpenSeat): ReadonlySet<string> {
  return OPEN_RANGES[seat];
}

export function preflopAdvice(
  handClass: string,
  position: PositionGroup,
  situation: PreflopSituation,
): PreflopAction {
  if (situation === 'facingRaise') {
    if (RERAISE_HANDS.has(handClass)) return 'raise';
    return CALL_RAISE_HANDS.has(handClass) ? 'call' : 'fold';
  }
  if (situation === 'facingReraise') {
    if (FOUR_BET_HANDS.has(handClass)) return 'raise';
    return CALL_RERAISE_HANDS.has(handClass) ? 'call' : 'fold';
  }
  const inRange = OPEN_RANGES[openSeatFor(position)].has(handClass);
  if (inRange) return 'raise';
  // The big blind has already paid, so it sees the flop for free instead of folding.
  return position === 'bb' ? 'check' : 'fold';
}

const OPEN_BIG_BLINDS = 3;
const RERAISE_MULTIPLE = 3;

/** Total to raise to when nobody has raised yet: 3 big blinds plus one per caller. */
export function openRaiseSize(bigBlind: number, callers: number): number {
  return bigBlind * (OPEN_BIG_BLINDS + callers);
}

/** Total to raise to against a bet or raise: three times what we face. */
export function reraiseSize(betFaced: number): number {
  return betFaced * RERAISE_MULTIPLE;
}

// ---------------------------------------------------------------------------
// Schema 2: after the community cards
// ---------------------------------------------------------------------------

export type PostflopAction = 'bet' | 'raise' | 'call' | 'check' | 'fold';

export interface PostflopSpot {
  made: MadeHand;
  /** Cards that complete a straight or a flush. */
  outs: number;
  /** Community cards still to be dealt: 2 on the flop, 1 on the turn, 0 on the river. */
  cardsToCome: 0 | 1 | 2;
  /** Everything in the middle, including the bet we face. */
  potBeforeCall: number;
  toCall: number;
  /** Streets after the flop on which we already bet or raised. */
  streetsBet: number;
  /** We bet on this street and were raised. */
  facingRaise: boolean;
  /** Calling puts someone all-in, so no further betting can follow. */
  callEndsBetting: boolean;
}

export interface PostflopAdvice {
  action: PostflopAction;
  /** Bet size as a share of the pot, present only for a bet. */
  potFraction?: number;
}

export const VALUE_BET_FRACTION = 2 / 3;
export const TOP_PAIR_BET_STREETS = 2;
export const TOP_PAIR_MAX_PRICE = 1 / 3;
export const WEAK_PAIR_MAX_PRICE = 0.2;
/** A flush draw or an open-ended straight draw. */
export const BIG_DRAW_OUTS = 8;
/** A bet of three quarters of the pot costs three tenths of the pot after the call. */
export const BIG_DRAW_MAX_PRICE = 0.3;
const PRICE_TOLERANCE = 1e-9;

/** Chance of completing the draw, as a share between 0 and 1, by the rule of 2 and 4. */
export function drawChance(spot: Pick<PostflopSpot, 'outs' | 'cardsToCome' | 'callEndsBetting'>): number {
  if (spot.cardsToCome === 0) return 0;
  const cardsCounted = spot.cardsToCome === 2 && spot.callEndsBetting ? 2 : 1;
  return ruleOfTwoAndFour(spot.outs, cardsCounted) / 100;
}

/** What decided the plan's choice after the flop: the holding alone, a draw's odds against the price, or a price limit. */
export type PostflopReason = 'holding' | 'drawOdds' | 'priceLimit';

export interface PostflopRule {
  action: PostflopAction;
  decidedBy: PostflopReason;
  /** The draw's chance to complete by the rule of 2 and 4, as a share, for a draw facing a bet; null otherwise. */
  drawChance: number | null;
  /** The highest call price the holding calls, as a share, when a price limit decided; null otherwise. */
  priceLimit: number | null;
}

/**
 * The plan after the flop together with the number that decided it, so a screen can show exactly the
 * comparison the plan made: a draw's odds against the call price, or the call price against the
 * holding's limit. Always agrees with `postflopAdvice`.
 */
export function postflopRule(spot: PostflopSpot): PostflopRule {
  const action = postflopAdvice(spot).action;
  const facingBet = spot.toCall > 0;
  const holding: PostflopRule = { action, decidedBy: 'holding', drawChance: null, priceLimit: null };
  if (!facingBet) return holding;
  const price = callPrice(spot.potBeforeCall, spot.toCall);
  const chance = drawChance(spot);
  const draws = spot.cardsToCome > 0 && spot.outs > 0;
  const drawPays = chance > price;
  switch (spot.made) {
    case 'strong':
    case 'nothing':
      return holding;
    case 'topPair':
      if (drawPays) return { ...holding, decidedBy: 'drawOdds', drawChance: chance };
      // Against a raise that leaves more betting, top pair folds whatever the price.
      if (spot.facingRaise && !spot.callEndsBetting) return holding;
      return { ...holding, decidedBy: 'priceLimit', priceLimit: TOP_PAIR_MAX_PRICE };
    case 'weakPair':
      if (drawPays) return { ...holding, decidedBy: 'drawOdds', drawChance: chance };
      return { ...holding, decidedBy: 'priceLimit', priceLimit: WEAK_PAIR_MAX_PRICE };
    case 'draw': {
      const bigDraw = spot.outs >= BIG_DRAW_OUTS && !spot.facingRaise;
      if (!drawPays && bigDraw && price <= BIG_DRAW_MAX_PRICE + PRICE_TOLERANCE) {
        return { ...holding, decidedBy: 'priceLimit', priceLimit: BIG_DRAW_MAX_PRICE };
      }
      return draws ? { ...holding, decidedBy: 'drawOdds', drawChance: chance } : holding;
    }
  }
}

export function postflopAdvice(spot: PostflopSpot): PostflopAdvice {
  const facingBet = spot.toCall > 0;
  const price = callPrice(spot.potBeforeCall, spot.toCall);
  const drawPays = facingBet && drawChance(spot) > price;
  const callOrFold = (affordable: boolean): PostflopAdvice => ({ action: affordable || drawPays ? 'call' : 'fold' });

  switch (spot.made) {
    case 'strong':
      return facingBet ? { action: 'raise' } : { action: 'bet', potFraction: VALUE_BET_FRACTION };
    case 'topPair':
      if (!facingBet) {
        return spot.streetsBet < TOP_PAIR_BET_STREETS
          ? { action: 'bet', potFraction: VALUE_BET_FRACTION }
          : { action: 'check' };
      }
      // Against a raise top pair gives up, unless the raise leaves no more betting: with most of
      // the chips already in, folding was the schema's most expensive habit against a solver.
      return callOrFold(price <= TOP_PAIR_MAX_PRICE + PRICE_TOLERANCE && (!spot.facingRaise || spot.callEndsBetting));
    case 'weakPair':
      return facingBet ? callOrFold(price <= WEAK_PAIR_MAX_PRICE + PRICE_TOLERANCE) : { action: 'check' };
    case 'draw': {
      if (!facingBet) return { action: 'check' };
      // A big draw also calls bets up to three quarters of the pot: against a solver that loses
      // less than folding, and against the table agents it costs nothing.
      const bigDraw = spot.outs >= BIG_DRAW_OUTS && !spot.facingRaise && price <= BIG_DRAW_MAX_PRICE + PRICE_TOLERANCE;
      return callOrFold(bigDraw);
    }
    case 'nothing':
      return { action: facingBet ? 'fold' : 'check' };
  }
}
