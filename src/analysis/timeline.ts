import type { Card } from '../core/cards';
import type { PositionGroup } from '../core/positions';
import type { ActionType, LoggedAction, Street } from '../game/engine';
import type { HandRecord } from '../game/record';
import { Ledger } from './ledger';
import { replayHero, type HeroDecision } from './replay';

export interface TimelineSeat {
  name: string;
  position: PositionGroup;
  stack: number;
  /** Chips put in on the street shown. */
  streetBet: number;
  folded: boolean;
  allIn: boolean;
  /** The seat's latest move on the street shown; a fold stays for the rest of the hand. */
  lastAction: ActionType | null;
}

/** The table at one moment of a finished hand. */
export interface TimelineStep {
  street: Street;
  /** Community cards visible at this moment. */
  board: Card[];
  pot: number;
  seats: TimelineSeat[];
  /** The action that led here. Null for the opening step (blinds posted) and the closing step. */
  action: LoggedAction | null;
  /** The schema verdict, when the action was a decision of the hero. */
  decision: HeroDecision | null;
  /** The last step: the whole board, with any uncalled bet already returned. */
  closing: boolean;
}

const VISIBLE_BOARD: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

/** The seat holding the dealer button, worked out from where the small blind sits. */
export function buttonSeatOf(record: HandRecord): number {
  const players = record.seats.length;
  const smallBlind = record.seats.findIndex((seat) => seat.position === 'sb');
  if (smallBlind < 0) return 0;
  return players === 2 ? smallBlind : (smallBlind - 1 + players) % players;
}

/**
 * Breaks a finished hand into the steps a viewer walks through:
 * the blinds, then one step per action, then the result.
 */
export function buildTimeline(record: HandRecord): TimelineStep[] {
  const ledger = new Ledger(record);
  const lastActions: (ActionType | null)[] = record.seats.map(() => null);
  const totals = record.seats.map(() => 0);
  const decisions = new Map(replayHero(record).map((decision) => [decision.actionIndex, decision]));

  const snapshot = (action: LoggedAction | null, decision: HeroDecision | null): TimelineStep => ({
    street: ledger.street,
    board: record.board.slice(0, VISIBLE_BOARD[ledger.street]),
    pot: ledger.pot,
    seats: record.seats.map((seat, index) => {
      const folded = ledger.folded[index] as boolean;
      const stack = ledger.stacks[index] as number;
      return {
        name: seat.name,
        position: seat.position,
        stack,
        streetBet: ledger.streetBets[index] as number,
        folded,
        allIn: !folded && stack === 0 && seat.startStack > 0,
        lastAction: lastActions[index] as ActionType | null,
      };
    }),
    action,
    decision,
    closing: false,
  });

  const steps: TimelineStep[] = [];
  let opened = false;
  record.actions.forEach((action, actionIndex) => {
    if (action.seat < 0 || action.seat >= record.seats.length) return;
    // The blinds and antes are shown together as the opening step.
    if (action.type !== 'post' && !opened) {
      steps.push(snapshot(null, null));
      opened = true;
    }
    if (ledger.enter(action.street)) {
      for (let seat = 0; seat < lastActions.length; seat += 1) {
        if (!(ledger.folded[seat] as boolean)) lastActions[seat] = null;
      }
    }
    ledger.apply(action);
    totals[action.seat] = (totals[action.seat] as number) + action.amount;
    if (action.type === 'post') return;
    lastActions[action.seat] = action.type;
    steps.push(snapshot(action, decisions.get(actionIndex) ?? null));
  });
  if (!opened) steps.push(snapshot(null, null));

  // A bet nobody matched went back to its owner, so the result shows the pot without it.
  const [highest = 0, second = 0] = [...totals].sort((a, b) => b - a);
  const last = snapshot(null, null);
  steps.push({
    ...last,
    board: [...record.board],
    pot: ledger.pot - (highest - second),
    seats: last.seats.map((seat) => ({ ...seat, streetBet: 0, lastAction: seat.folded ? 'fold' : null })),
    closing: true,
  });
  return steps;
}
