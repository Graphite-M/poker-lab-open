import type { Card } from '../core/cards';
import { handClassOf } from '../core/hands';
import type { PositionGroup } from '../core/positions';
import {
  postflopAdvice,
  preflopAdvice,
  type PostflopAction,
  type PostflopSpot,
  type PreflopAction,
  type PreflopSituation,
} from '../core/schema';
import { describeSpot } from '../core/spot';
import type { ActionType, Street } from '../game/engine';
import type { HandRecord } from '../game/record';
import { Ledger } from './ledger';

interface DecisionBase {
  /** Position of the judged action in the record's action log. */
  actionIndex: number;
  action: ActionType;
  /** Whether the rules allowed the hero to bet or raise at this point. */
  couldRaise: boolean;
  followsSchema: boolean;
}

export interface PreflopDecision extends DecisionBase {
  street: 'preflop';
  handClass: string;
  position: PositionGroup;
  situation: PreflopSituation;
  toCall: number;
  advice: PreflopAction;
}

export interface PostflopDecision extends DecisionBase {
  street: Exclude<Street, 'preflop'>;
  /** Community cards visible at the moment of the decision. */
  board: Card[];
  spot: PostflopSpot;
  advice: PostflopAction;
}

export type HeroDecision = PreflopDecision | PostflopDecision;

const BOARD_CARDS: Record<Exclude<Street, 'preflop'>, number> = { flop: 3, turn: 4, river: 5 };

const isAggressive = (action: string): boolean => action === 'bet' || action === 'raise';

function followsPreflop(action: ActionType, advice: PreflopAction, toCall: number, couldRaise: boolean): boolean {
  const done = isAggressive(action) ? 'raise' : action;
  // Folding is never needed when checking is free, so the two count as the same choice.
  const wanted = advice === 'fold' && toCall === 0 ? 'check' : advice;
  if (done === wanted) return true;
  return wanted === 'raise' && done === 'call' && !couldRaise;
}

function followsPostflop(action: ActionType, advice: PostflopAction, couldRaise: boolean): boolean {
  if (isAggressive(action) && isAggressive(advice)) return true;
  if (action === advice) return true;
  return advice === 'raise' && action === 'call' && !couldRaise;
}

/**
 * Walks through a finished hand and rebuilds what the hero knew at each decision,
 * then asks the schema what it would have done there.
 *
 * The bookkeeping mirrors the table engine rule for rule (what there is to call,
 * when raising is open), so sparring hands and imported hands are judged alike.
 * A test replays random engine hands and checks the two never disagree.
 */
export function replayHero(record: HandRecord): HeroDecision[] {
  const hero = record.heroSeat;
  const heroSeat = record.seats[hero];
  if (heroSeat === undefined) return [];

  const handClass = handClassOf(record.heroCards[0], record.heroCards[1]);
  const ledger = new Ledger(record);
  const { stacks, streetBets, folded } = ledger;
  const decisions: HeroDecision[] = [];

  /** The bet to match on this street; before the flop never less than the big blind. */
  let currentBet = record.bigBlind;
  let lastRaiseSize = record.bigBlind;
  let preflopRaises = 0;
  let preflopCallers = 0;
  let heroStreetsBet = 0;
  let heroAggressedThisStreet = false;
  /** The bet the hero faced when last acting on this street; null until the hero acts. */
  let heroMatchedBet: number | null = null;

  record.actions.forEach((action, actionIndex) => {
    if (action.seat < 0 || action.seat >= record.seats.length) return;
    if (ledger.enter(action.street)) {
      currentBet = 0;
      lastRaiseSize = record.bigBlind;
      heroAggressedThisStreet = false;
      heroMatchedBet = null;
    }

    const street = ledger.street;
    if (action.seat === hero && action.type !== 'post') {
      const heroStack = stacks[hero] as number;
      const heroStreetBet = streetBets[hero] as number;
      const othersIn = Array.from(record.seats.keys()).filter((index) => index !== hero && !(folded[index] as boolean));
      const othersWithChips = othersIn.filter((index) => (stacks[index] as number) > 0).length;
      // When everyone else still in is all-in for less than the bet, only their bets can be called.
      const highestCallable = Math.max(
        0,
        ...othersIn.map((index) => ((stacks[index] as number) > 0 ? currentBet : (streetBets[index] as number))),
      );
      const toCall = Math.min(Math.max(0, Math.min(currentBet, highestCallable) - heroStreetBet), heroStack);
      const callEndsBetting = othersWithChips + (heroStack > toCall ? 1 : 0) <= 1;
      const raisingOpen = heroMatchedBet === null || currentBet - heroMatchedBet >= lastRaiseSize;
      const couldRaise = raisingOpen && heroStreetBet + heroStack > currentBet && othersWithChips > 0;

      if (street === 'preflop') {
        let situation: PreflopSituation = preflopCallers > 0 ? 'limped' : 'unopened';
        if (preflopRaises === 1) situation = 'facingRaise';
        if (preflopRaises >= 2) situation = 'facingReraise';
        const advice = preflopAdvice(handClass, heroSeat.position, situation);
        decisions.push({
          actionIndex,
          street,
          handClass,
          position: heroSeat.position,
          situation,
          toCall,
          action: action.type,
          advice,
          couldRaise,
          followsSchema: followsPreflop(action.type, advice, toCall, couldRaise),
        });
      } else {
        const board = record.board.slice(0, BOARD_CARDS[street]);
        // A record whose board is shorter than its streets is damaged; skip the decision, keep the totals.
        if (board.length === BOARD_CARDS[street]) {
          const spot = describeSpot({
            hole: record.heroCards,
            board,
            pot: ledger.pot,
            toCall,
            streetsBet: heroStreetsBet,
            facingRaise: heroAggressedThisStreet && toCall > 0,
            callEndsBetting,
          });
          const advice = postflopAdvice(spot).action;
          decisions.push({
            actionIndex,
            street,
            board,
            spot,
            action: action.type,
            advice,
            couldRaise,
            followsSchema: followsPostflop(action.type, advice, couldRaise),
          });
        }
      }
    }

    const aggressive = isAggressive(action.type);
    if (aggressive) {
      const raiseSize = action.to - currentBet;
      if (raiseSize >= lastRaiseSize) lastRaiseSize = raiseSize;
    }
    ledger.apply(action);
    if (action.to > currentBet) currentBet = action.to;

    if (street === 'preflop') {
      if (aggressive) preflopRaises += 1;
      else if (action.type === 'call' && preflopRaises === 0) preflopCallers += 1;
    } else if (aggressive && action.seat === hero && !heroAggressedThisStreet) {
      heroStreetsBet += 1;
    }
    if (action.seat === hero && action.type !== 'post') {
      heroMatchedBet = currentBet;
      if (aggressive) heroAggressedThisStreet = true;
    }
  });

  return decisions;
}
