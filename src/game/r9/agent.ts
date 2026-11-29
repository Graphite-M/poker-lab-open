import type { DecisionView, LoggedAction, PlayerAction } from '../engine';
import { createGuardedLearner } from './guard';

export interface R9AgentMetrics {
  actorSeat: number | null;
  targetSeat: number | null;
  seatCount: number | null;
  decisions: number;
  r3Eligible: number;
  changedFromBase: number;
  publicObservations: number;
  ownResponses: number;
  fieldResponses: number;
  coldChangingProposals: number;
  coldAllInProposals: number;
  coldAllInsPrevented: number;
  observedRiverResponses: number;
  lastCompletedHandIndex: number;
}

export type R9TraceReason = 'base-action' | 'macro-r3' | 'cold-river-all-in-guard';

/** Action-only trace. It never exposes cards, equity, model beliefs, or hidden outcomes. */
export interface R9Trace {
  street: DecisionView['street'];
  actorSeat: number;
  targetSeat: number;
  nextSeat: number | null;
  base: PlayerAction;
  proposal: PlayerAction;
  selected: PlayerAction;
  reason: R9TraceReason;
  observedRiverResponses: number;
}

export interface R9Agent {
  choose(
    view: DecisionView,
    targetSeat: number,
    nextSeat: number | null,
    base: PlayerAction,
    random: number,
  ): PlayerAction;
  finish(
    actions: readonly LoggedAction[],
    handIndex: number,
    actor: number,
    target: number,
    seatCount: number,
  ): void;
  metrics(): R9AgentMetrics;
  trace(): R9Trace | null;
}

function copyAction(action: PlayerAction): PlayerAction {
  return action.to === undefined ? { type: action.type } : { type: action.type, to: action.to };
}

function sameAction(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function traceAction(trace: Record<string, unknown> | null, key: string): PlayerAction | null {
  if (trace === null) return null;
  const value = trace[key];
  if (typeof value !== 'object' || value === null) return null;
  const type = Reflect.get(value, 'type');
  const to = Reflect.get(value, 'to');
  if (type !== 'fold' && type !== 'check' && type !== 'call' && type !== 'bet' && type !== 'raise') return null;
  if (to !== undefined && (typeof to !== 'number' || !Number.isInteger(to))) return null;
  return to === undefined ? { type } : { type, to };
}

function validSeat(seat: number, seatCount: number): boolean {
  return Number.isInteger(seat) && seat >= 0 && seat < seatCount;
}

/**
 * One instance belongs to one acting seat and one modeled target. The licensed
 * historical Macro-R3 and R9 guard choose the action. This adapter
 * exposes only a small action-level trace and safe public counters.
 */
export function createR9Agent(): R9Agent {
  const learner = createGuardedLearner();
  let actorSeat: number | null = null;
  let targetSeat: number | null = null;
  let seatCount: number | null = null;
  let decisions = 0;
  let changedFromBase = 0;
  let coldAllInProposals = 0;
  let lastCompletedHandIndex = -1;
  let lastTrace: R9Trace | null = null;

  return {
    choose(view, target, nextSeat, base, random) {
      if (actorSeat !== null && actorSeat !== view.seat) throw new Error('R9Agent cannot change its actor seat.');
      if (targetSeat !== null && targetSeat !== target) throw new Error('R9Agent cannot change its modeled target.');
      if (!Number.isInteger(view.seat) || view.seat < 0 || view.seat >= 9) {
        throw new RangeError('actor seat must be between 0 and 8.');
      }
      if (!Number.isInteger(target) || target < 0 || target >= 9 || target === view.seat) {
        throw new RangeError('targetSeat must be a different seat between 0 and 8.');
      }
      if (nextSeat !== null && (!Number.isInteger(nextSeat) || nextSeat < 0 || nextSeat >= 9)) {
        throw new RangeError('nextSeat must be null or between 0 and 8.');
      }
      actorSeat = view.seat;
      targetSeat = target;
      decisions += 1;

      // Solver strategy selection uses the caller's already-drawn variate. The
      // equity estimate uses its own deterministic, internally seeded stream.
      const priorStats = learner.readStats();
      const observed = typeof priorStats.observedRiverResponses === 'number'
        ? priorStats.observedRiverResponses
        : 0;
      const selected = learner.choose(view, target, nextSeat, copyAction(base), random);
      const rawTrace = learner.publicTrace();
      const rawProposal = traceAction(rawTrace, 'proposal') ?? traceAction(rawTrace, 'selected');
      const proposal = rawProposal ?? copyAction(selected);
      const coldDecision = view.street === 'river' && view.opponents === 1 && nextSeat === target &&
        view.currentBet === 0 && view.legal.canCheck && view.legal.canRaise;
      const coldChanging = coldDecision && observed === 0 && !sameAction(base, proposal);

      const allInProposal = coldChanging && proposal.type === 'bet' &&
        proposal.to === view.streetBet + view.stack;
      if (allInProposal) coldAllInProposals += 1;
      const prevented = allInProposal && sameAction(base, selected);
      const chosen = copyAction(selected);
      if (!sameAction(base, chosen)) changedFromBase += 1;

      const reason: R9TraceReason = prevented
        ? 'cold-river-all-in-guard'
        : !sameAction(base, proposal) ? 'macro-r3' : 'base-action';
      lastTrace = {
        street: view.street,
        actorSeat: view.seat,
        targetSeat: target,
        nextSeat,
        base: copyAction(base),
        proposal: copyAction(proposal),
        selected: copyAction(chosen),
        reason,
        observedRiverResponses: observed,
      };
      return chosen;
    },

    finish(actions, handIndex, actor, target, actualSeatCount) {
      if (handIndex <= lastCompletedHandIndex) return;
      if (!Number.isInteger(actualSeatCount) || actualSeatCount < 2 || actualSeatCount > 9) {
        throw new RangeError('seatCount must be between 2 and 9.');
      }
      if (!validSeat(actor, actualSeatCount) || !validSeat(target, actualSeatCount) || actor === target) {
        throw new RangeError('actor and target must be distinct seats at this table.');
      }
      if (actorSeat !== null && actorSeat !== actor) throw new Error('R9Agent finish actor does not match its decision seat.');
      if (targetSeat !== null && targetSeat !== target) throw new Error('R9Agent finish target does not match its modeled target.');
      if (seatCount !== null && seatCount !== actualSeatCount) throw new Error('R9Agent table size cannot change between hands.');
      for (const action of actions) {
        if (!validSeat(action.seat, actualSeatCount)) throw new RangeError('Public action contains a seat outside this table.');
      }

      actorSeat = actor;
      targetSeat = target;
      seatCount = actualSeatCount;
      lastCompletedHandIndex = handIndex;
      learner.finish(actions.map((action) => ({ ...action })), handIndex, actor, target, actualSeatCount);
    },

    metrics() {
      const learned = learner.readStats();
      return {
        actorSeat,
        targetSeat,
        seatCount,
        decisions,
        r3Eligible: typeof learned.eligible === 'number' ? learned.eligible : 0,
        changedFromBase,
        publicObservations: typeof learned.observations === 'number' ? learned.observations : 0,
        ownResponses: typeof learned.ownResponses === 'number' ? learned.ownResponses : 0,
        fieldResponses: typeof learned.fieldResponses === 'number' ? learned.fieldResponses : 0,
        coldChangingProposals: typeof learned.coldChanges === 'number' ? learned.coldChanges : 0,
        coldAllInProposals,
        coldAllInsPrevented: typeof learned.coldShovesPrevented === 'number' ? learned.coldShovesPrevented : 0,
        observedRiverResponses: typeof learned.observedRiverResponses === 'number'
          ? learned.observedRiverResponses
          : 0,
        lastCompletedHandIndex,
      };
    },

    trace() {
      return lastTrace === null ? null : {
        ...lastTrace,
        base: copyAction(lastTrace.base),
        proposal: copyAction(lastTrace.proposal),
        selected: copyAction(lastTrace.selected),
      };
    },
  };
}
