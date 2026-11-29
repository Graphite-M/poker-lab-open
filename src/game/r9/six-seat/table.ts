// Historical LEM R9 six-seat session implementation. Import paths were adapted to
// the public Apache-2.0 game primitives and the shared historical guard entry.
import { createRng, formatCard, fullDeck, shuffle, type Rng } from '../../../core/cards';
import { adaptProfileToHero, createHeroTendencies, createStyleAgent, summarizeAdaptation, updateHeroTendencies, type HeroTendencies } from '../../adaptive';
import { BOTS, decide } from '../../bots';
import { Hand, type DecisionView, type LoggedAction, type PlayerAction } from '../../engine';
import { recordHand, type HandRecord } from '../../record';
import { Evidence, Gate, type Signal } from './detector';
import { createGuardedLearner } from '../guard';

export const API_VERSION = '4.0.0-r9-cold-river';
export const SEATS = 6;
export const SMALL_BLIND = 5;
export const BIG_BLIND = 10;
export const STARTING_STACK = 1_000;
export const DETECTOR_THRESHOLD = 4.75;
export type SessionMode = 'macro' | 'baseline';

const EVENT_KEYS = ['heroFoldPost', 'heroFoldPre', 'heroBetRaisePost'] as const;
const TRIAL_KEYS = ['heroFaceBetPost', 'heroFaceRaisePre', 'heroActPost'] as const;
const PRIORS = [0.2, 0.91, 0.33] as const;
const RECENT_DECAY = Math.pow(0.5, 1 / 60);

export interface SessionHandle {
  readonly sessionId: number;
}

export interface PublicDecisionView {
  handNumber: number;
  seat: number;
  holeCards: [string, string];
  board: string[];
  street: DecisionView['street'];
  position: DecisionView['position'];
  pot: number;
  toCall: number;
  currentBet: number;
  streetBet: number;
  stack: number;
  bigBlind: number;
  legal: DecisionView['legal'];
  opponents: number;
  situation: DecisionView['situation'];
  callers: number;
  streetsBet: number;
  facingRaise: boolean;
  callEndsBetting: boolean;
}

export interface PublicHandEvidence {
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  heroSeat: number;
  seats: Array<{ seat: number; position: string; startStack: number }>;
  heroCards: [string, string];
  board: string[];
  /** Only cards actually shown at showdown. Folded and mucked cards are omitted. */
  revealed: Array<{ seat: number; cards: [string, string] }>;
  actions: Array<{ street: string; seat: number; type: string; amount: number; to: number }>;
  /** Public net payout by seat after the hand is complete. */
  nets: number[];
  heroNet: number;
  wentToShowdown: boolean;
}

export interface DetectorEvent {
  handNumber: number;
  event: 'enter' | 'exit';
  score: number;
  dimension: number;
  direction: number;
  window: number;
}

export interface ProfileUpdate {
  handNumber: number;
  mainEvent: DetectorEvent | null;
  rearmEvent: DetectorEvent | null;
  mainDetectorActive: boolean;
  rearmMonitorActive: boolean;
  publicDelta: number[];
}

interface RecentCounts {
  values: number[];
}

type AgentLearner = ReturnType<typeof createGuardedLearner>;

export interface AgentModelSnapshot {
  seat: number;
  mode: SessionMode;
  completedThroughHand: number;
  trace: unknown;
  stats: unknown;
  integration: { decisions: number; changedAction: number; invalidOutput: number };
}

interface InternalSession {
  seed: number;
  id: number;
  firstButton: number;
  mode: SessionMode;
  handNumber: number;
  hand: Hand;
  agentRng: Rng;
  macroRngs: Array<Rng | null>;
  learners: Array<AgentLearner | null>;
  agentSnapshots: Array<AgentModelSnapshot | null>;
  modelFinishedForHand: boolean;
  integrationCounts: Array<{ decisions: number; changedAction: number; invalidOutput: number }>;
  raw: HeroTendencies;
  recent: RecentCounts;
  evidence: Evidence;
  gate: Gate;
  rearmEvidence: Evidence;
  rearmGate: Gate;
  mainEvents: DetectorEvent[];
  rearmEvents: DetectorEvent[];
  pendingEvidence: PublicHandEvidence | null;
  pendingRecord: HandRecord | null;
  profileUpdated: boolean;
  latestSignals: { main: Signal | null; rearm: Signal | null };
}

const sessions = new WeakMap<SessionHandle, InternalSession>();
let nextSessionId = 1;

function getSession(handle: SessionHandle): InternalSession {
  const session = sessions.get(handle);
  if (session === undefined) throw new Error('Unknown or expired session handle.');
  return session;
}

/** Matches the pinned app harness: FNV-1a text seed, then its Mulberry32 stream. */
function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function streamFor(seed: number, hand: number, label: string): Rng {
  return createRng(hashSeed(`${String(seed)}:${String(hand)}:${label}`));
}

function randomSeed(): number {
  const values = new Uint32Array(1);
  if (globalThis.crypto?.getRandomValues !== undefined) {
    globalThis.crypto.getRandomValues(values);
    return values[0] as number;
  }
  return hashSeed(`${String(Date.now())}:${String(Math.random())}`);
}

function makeHand(seed: number, handNumber: number, firstButton: number): { hand: Hand; agentRng: Rng } {
  const deck = shuffle(fullDeck(), streamFor(seed, handNumber, 'deck'));
  const agentRng = streamFor(seed, handNumber, 'agents');
  const hand = new Hand({
    seats: [{ name: 'Hero', stack: STARTING_STACK }, ...Array.from({ length: SEATS - 1 }, (_, index) => ({ name: `Agent ${String(index + 1)}`, stack: STARTING_STACK }))],
    button: (firstButton + handNumber) % SEATS,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    rng: agentRng,
    deck,
  });
  return { hand, agentRng };
}

function makeMacroRngs(seed: number, handNumber: number): Array<Rng | null> {
  return Array.from({ length: SEATS }, (_, seat) => seat === 0 ? null : streamFor(seed, handNumber, `macro-seat-${String(seat)}`));
}

function copySerializable<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

function safePublicTrace(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return null;
  const selected = Reflect.get(value, 'selected');
  const base = Reflect.get(value, 'base');
  const actionType = Reflect.get(value, 'actionType');
  if (typeof actionType !== 'string') return null;
  const validAction = (action: unknown): action is PlayerAction =>
    typeof action === 'object' && action !== null && typeof Reflect.get(action, 'type') === 'string';
  return {
    actionType,
    changedFromBase: validAction(selected) && validAction(base) ? !actionEquals(selected, base) : false,
  };
}

function safePublicStats(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return null;
  const keys = [
    'eligible', 'changedFromBase', 'interventions', 'modeledSpendChips', 'observations', 'ownResponses',
    'fieldResponses', 'changedByShaping', 'changedByInformation', 'budgetViolations', 'eligibleBets',
    'opportunityCapChips', 'escrowIssuedChips', 'pressureSamples', 'creditChips', 'lastHand',
    'mixedDecisions', 'strictImprovement', 'worstGap', 'actualDifferentPure',
  ];
  const result: Record<string, number> = {};
  for (const key of keys) {
    const field = Reflect.get(value, key);
    if (typeof field === 'number' && Number.isFinite(field)) result[key] = field;
  }
  return result;
}

function isLegalIntervention(view: DecisionView, action: unknown): action is PlayerAction {
  if (typeof action !== 'object' || action === null) return false;
  const type = Reflect.get(action, 'type');
  if (typeof type !== 'string') return false;
  switch (type) {
    case 'fold':
      return true;
    case 'check':
      return view.legal.canCheck;
    case 'call':
      return view.legal.callAmount > 0;
    case 'bet':
    case 'raise': {
      const to = Reflect.get(action, 'to');
      return view.legal.canRaise && Number.isInteger(to) && to >= view.legal.minRaiseTo && to <= view.legal.maxRaiseTo;
    }
    default:
      return false;
  }
}

function actionEquals(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function nextHeadsUpOpponent(session: InternalSession, learnerSeat: number): number | null {
  const live = session.hand.seats.flatMap((seat, index) => seat.folded ? [] : [index]);
  if (live.length !== 2 || !live.includes(learnerSeat)) return null;
  return live.find((seat) => seat !== learnerSeat) ?? null;
}

function chooseAgentAction(session: InternalSession, view: DecisionView, base: PlayerAction): PlayerAction {
  const seat = view.seat;
  if (session.mode !== 'macro') return base;
  const learner = session.learners[seat];
  const rng = session.macroRngs[seat];
  if (learner === null || learner === undefined || rng === null || rng === undefined) return base;

  const counts = session.integrationCounts[seat];
  if (counts === undefined) return base;
  counts.decisions += 1;
  const modelView: DecisionView = {
    ...view,
    hole: [view.hole[0], view.hole[1]],
    board: [...view.board],
    legal: { ...view.legal },
  };
  let proposed: unknown;
  try {
    proposed = learner.choose(modelView, 0, nextHeadsUpOpponent(session, seat), { ...base }, rng());
  } catch {
    counts.invalidOutput += 1;
    return base;
  }
  if (!isLegalIntervention(view, proposed)) {
    counts.invalidOutput += 1;
    return base;
  }
  if (!actionEquals(base, proposed)) counts.changedAction += 1;
  return proposed;
}

function finishAgentModels(session: InternalSession): void {
  if (session.modelFinishedForHand) return;
  const handNumber = session.handNumber + 1;
  if (session.mode === 'baseline') {
    for (let seat = 1; seat < SEATS; seat += 1) {
      session.agentSnapshots[seat] = {
        seat,
        mode: 'baseline',
        completedThroughHand: handNumber,
        trace: null,
        stats: null,
        integration: { decisions: 0, changedAction: 0, invalidOutput: 0 },
      };
    }
    session.modelFinishedForHand = true;
    return;
  }
  const publicActions: LoggedAction[] = session.hand.log.map((action) => ({ ...action }));
  for (let seat = 1; seat < SEATS; seat += 1) {
    const learner = session.learners[seat];
    const counts = session.integrationCounts[seat];
    if (learner === null || learner === undefined || counts === undefined) continue;
    // The learner protocol uses a zero-based hand index; the public snapshot is one-based.
    learner.finish(publicActions.map((action) => ({ ...action })), session.handNumber, seat, 0);
    session.agentSnapshots[seat] = {
      seat,
      mode: 'macro',
      completedThroughHand: handNumber,
      trace: safePublicTrace(learner.publicTrace()),
      stats: safePublicStats(learner.readStats()),
      integration: { ...counts },
    };
    session.integrationCounts[seat] = { decisions: 0, changedAction: 0, invalidOutput: 0 };
  }
  session.modelFinishedForHand = true;
}

function ratesFromRecent(raw: HeroTendencies, recent: RecentCounts): number[] {
  const allTime = PRIORS.map((prior, index) => (10 * prior + raw[EVENT_KEYS[index] as (typeof EVENT_KEYS)[number]]) / (10 + raw[TRIAL_KEYS[index] as (typeof TRIAL_KEYS)[number]]));
  const recentRates = PRIORS.map((prior, index) => (recent.values[index] + 10 * prior) / (recent.values[index + 3] + 10));
  return recentRates.map((rate, index) => 0.75 * rate + 0.25 * (allTime[index] as number));
}

function projectedTendencies(session: InternalSession): HeroTendencies {
  if (!session.gate.active) return session.raw;
  const rates = ratesFromRecent(session.raw, session.recent);
  const view = { ...session.raw };
  EVENT_KEYS.forEach((key, index) => {
    const trials = session.raw[TRIAL_KEYS[index] as (typeof TRIAL_KEYS)[number]];
    const prediction = rates[index] as number;
    view[key] = Math.max(0, Math.min(trials, prediction * (trials + 10) - 10 * (PRIORS[index] as number)));
  });
  return view;
}

function driveAgents(session: InternalSession): void {
  while (!session.hand.finished && session.hand.toAct !== 0) {
    const view = session.hand.view();
    const hero = session.hand.seats[0];
    if (hero === undefined) throw new Error('The practice seat is missing.');
    const context = {
      heroInPot: !hero.folded,
      street: view.street,
      canCheck: view.legal.canCheck,
      opponents: view.opponents,
      situation: view.situation,
      heroInBlinds: hero.position === 'sb' || hero.position === 'bb',
    };
    const profile = adaptProfileToHero(BOTS.solid.profile, projectedTendencies(session), context).effective;
    const base = decide(createStyleAgent(profile), view, session.agentRng);
    session.hand.act(chooseAgentAction(session, view, base));
  }
}

function publicView(session: InternalSession): PublicDecisionView | null {
  if (session.pendingEvidence !== null || session.hand.finished || session.hand.toAct !== 0) return null;
  const view = session.hand.view();
  return {
    handNumber: session.handNumber + 1,
    seat: 0,
    holeCards: [formatCard(view.hole[0]), formatCard(view.hole[1])],
    board: view.board.map(formatCard),
    street: view.street,
    position: view.position,
    pot: view.pot,
    toCall: view.toCall,
    currentBet: view.currentBet,
    streetBet: view.streetBet,
    stack: view.stack,
    bigBlind: view.bigBlind,
    legal: { ...view.legal },
    opponents: view.opponents,
    situation: view.situation,
    callers: view.callers,
    streetsBet: view.streetsBet,
    facingRaise: view.facingRaise,
    callEndsBetting: view.callEndsBetting,
  };
}

function publicEvidence(record: HandRecord, handNumber: number): PublicHandEvidence {
  const revealed = (record.revealed ?? []).flatMap((cards, seat) => cards === null ? [] : [{ seat, cards: [formatCard(cards[0]), formatCard(cards[1])] as [string, string] }]);
  return {
    handNumber,
    smallBlind: record.smallBlind,
    bigBlind: record.bigBlind,
    heroSeat: record.heroSeat,
    seats: record.seats.map((seat, index) => ({ seat: index, position: seat.position, startStack: seat.startStack })),
    heroCards: [formatCard(record.heroCards[0]), formatCard(record.heroCards[1])],
    board: record.board.map(formatCard),
    revealed,
    actions: record.actions.map((action) => ({ ...action })),
    nets: [...(record.nets ?? [])],
    heroNet: record.heroNet,
    wentToShowdown: record.wentToShowdown,
  };
}

function deltaBetween(before: HeroTendencies, after: HeroTendencies): number[] {
  return [
    ...EVENT_KEYS.map((key) => after[key] - before[key]),
    ...TRIAL_KEYS.map((key) => after[key] - before[key]),
  ];
}

function eventFrom(handNumber: number, event: 'enter' | 'exit' | undefined, signal: Signal | undefined): DetectorEvent | null {
  if (event === undefined || signal === undefined) return null;
  return { handNumber, event, score: signal.score, dimension: signal.dimension, direction: signal.direction, window: signal.window };
}

function completedHandEvidence(session: InternalSession): PublicHandEvidence {
  if (!session.hand.finished) throw new Error('The current hand has not finished.');
  finishAgentModels(session);
  if (session.pendingEvidence === null) {
    const record = recordHand(session.hand, 0, `lem-${String(session.id)}-${String(session.handNumber + 1)}`, session.handNumber + 1);
    session.pendingRecord = record;
    session.pendingEvidence = publicEvidence(record, session.handNumber + 1);
  }
  return session.pendingEvidence;
}

function currentOutcome(session: InternalSession): ActionOutcome {
  if (session.pendingEvidence !== null) return { status: 'handComplete', evidence: session.pendingEvidence };
  if (session.hand.finished) {
    if (session.profileUpdated) return { status: 'readyForNextHand', handNumber: session.handNumber + 1 };
    return { status: 'handComplete', evidence: completedHandEvidence(session) };
  }
  const decision = publicView(session);
  if (decision === null) throw new Error('The current hand state is not ready.');
  return { status: 'decision', decision };
}

function assertPlayerAction(action: unknown): asserts action is PlayerAction {
  const type = typeof action === 'object' && action !== null ? Reflect.get(action, 'type') : null;
  if (typeof type !== 'string' || !['fold', 'check', 'call', 'bet', 'raise'].includes(type)) {
    throw new Error('Choose fold, check, call, bet, or raise.');
  }
}

/** Starts a deterministic 6-seat play-chip session. Each hand uses fresh 1,000-chip stacks. */
export function startSession(options: { seed?: number; firstButton?: number; mode?: SessionMode } = {}): SessionHandle {
  const id = nextSessionId++;
  const seed = options.seed ?? randomSeed();
  if (!Number.isSafeInteger(seed)) throw new Error('The seed must be a safe integer.');
  const firstButton = options.firstButton ?? 0;
  if (!Number.isInteger(firstButton) || firstButton < 0 || firstButton >= SEATS) throw new Error('The first button must be a seat from 0 through 5.');
  const mode = options.mode ?? 'macro';
  if (mode !== 'macro' && mode !== 'baseline') throw new Error('Choose macro or baseline mode.');
  const { hand, agentRng } = makeHand(seed, 0, firstButton);
  const handle = Object.freeze({ sessionId: id });
  const session: InternalSession = {
    seed,
    id,
    firstButton,
    mode,
    handNumber: 0,
    hand,
    agentRng,
    macroRngs: makeMacroRngs(seed, 0),
    learners: Array.from({ length: SEATS }, (_, seat) => seat === 0 || mode === 'baseline' ? null : createGuardedLearner()),
    agentSnapshots: Array(SEATS).fill(null),
    modelFinishedForHand: false,
    integrationCounts: Array.from({ length: SEATS }, () => ({ decisions: 0, changedAction: 0, invalidOutput: 0 })),
    raw: createHeroTendencies(),
    recent: { values: [0, 0, 0, 0, 0, 0] },
    evidence: new Evidence(),
    gate: new Gate(DETECTOR_THRESHOLD),
    rearmEvidence: new Evidence(),
    rearmGate: new Gate(DETECTOR_THRESHOLD),
    mainEvents: [],
    rearmEvents: [],
    pendingEvidence: null,
    pendingRecord: null,
    profileUpdated: false,
    latestSignals: { main: null, rearm: null },
  };
  driveAgents(session);
  sessions.set(handle, session);
  return handle;
}

/** Returns only the acting player's hole cards. Opponent hole cards are never part of this view. */
export function currentDecision(handle: SessionHandle): PublicDecisionView | null {
  const outcome = currentOutcome(getSession(handle));
  return outcome.status === 'decision' ? outcome.decision : null;
}

/** Returns the public decision or the public result if the hand ended before the player acted. */
export function currentState(handle: SessionHandle): ActionOutcome {
  return currentOutcome(getSession(handle));
}

export type ActionOutcome =
  | { status: 'decision'; decision: PublicDecisionView }
  | { status: 'handComplete'; evidence: PublicHandEvidence }
  | { status: 'readyForNextHand'; handNumber: number };

/** Applies one legal player action, then advances the five agents until the next player decision. */
export function chooseLegalAction(handle: SessionHandle, action: PlayerAction): ActionOutcome {
  const session = getSession(handle);
  if (session.pendingEvidence !== null) throw new Error('Update the profile before starting another hand.');
  if (session.hand.toAct !== 0 || session.hand.finished) throw new Error('The player has no action to choose now.');
  assertPlayerAction(action);
  session.hand.act(action);
  driveAgents(session);
  return currentOutcome(session);
}

/** Applies one finished-hand public action log to the original adaptive profile and both monitors. */
export function updateProfile(handle: SessionHandle, evidence: PublicHandEvidence): ProfileUpdate {
  const session = getSession(handle);
  if (session.pendingEvidence !== evidence || session.pendingRecord === null) throw new Error('Update with the unfinished hand evidence returned by the session.');
  const handNumber = session.handNumber + 1;
  const before = session.raw;
  // Update from the canonical internal record. UI edits to its separate public evidence copy
  // cannot change counts used by the player model.
  const after = updateHeroTendencies(before, session.pendingRecord);
  const delta = deltaBetween(before, after);
  session.raw = after;
  session.recent.values = session.recent.values.map((value, index) => value * RECENT_DECAY + (delta[index] as number));

  const mainSignal = session.evidence.observe(delta);
  const mainEventName = session.gate.observe(mainSignal);
  const rearmSignal = session.rearmEvidence.observe(delta);
  const rearmEventName = session.rearmGate.observe(rearmSignal);
  const mainEvent = eventFrom(handNumber, mainEventName, mainSignal);
  const rearmEvent = eventFrom(handNumber, rearmEventName, rearmSignal);
  if (mainEvent !== null) session.mainEvents.push(mainEvent);
  if (rearmEvent !== null) {
    session.rearmEvents.push(rearmEvent);
    if (rearmEvent.event === 'enter') {
      // A second monitor notices further changes, including a return to an earlier style.
      // It is observational only and never changes the policy used to choose moves.
      session.rearmEvidence = new Evidence();
      session.rearmGate = new Gate(DETECTOR_THRESHOLD);
    }
  }
  session.latestSignals = { main: mainSignal ?? null, rearm: rearmSignal ?? null };
  session.pendingEvidence = null;
  session.pendingRecord = null;
  session.profileUpdated = true;
  return {
    handNumber,
    mainEvent: mainEvent === null ? null : { ...mainEvent },
    rearmEvent: rearmEvent === null ? null : { ...rearmEvent },
    mainDetectorActive: session.gate.active,
    rearmMonitorActive: session.rearmGate.active,
    publicDelta: [...delta],
  };
}

/** Starts the next hand after the completed hand was added to the profile. */
export function startNextHand(handle: SessionHandle): ActionOutcome {
  const session = getSession(handle);
  if (session.pendingEvidence !== null) throw new Error('Update the profile before starting another hand.');
  if (!session.hand.finished) throw new Error('Finish the current hand before starting another.');
  if (!session.profileUpdated) throw new Error('Update the profile before starting another hand.');
  session.handNumber += 1;
  const next = makeHand(session.seed, session.handNumber, session.firstButton);
  session.hand = next.hand;
  session.agentRng = next.agentRng;
  session.macroRngs = makeMacroRngs(session.seed, session.handNumber);
  session.modelFinishedForHand = false;
  session.profileUpdated = false;
  driveAgents(session);
  return currentOutcome(session);
}

/** Returns a copy of an agent's learner data through the last completed hand. */
export function readAgentModel(handle: SessionHandle, seat: number): AgentModelSnapshot {
  const session = getSession(handle);
  if (!Number.isInteger(seat) || seat <= 0 || seat >= SEATS) throw new Error('Choose an agent seat from 1 through 5.');
  const snapshot = session.agentSnapshots[seat];
  if (snapshot === null || snapshot === undefined) {
    return {
      seat,
      mode: session.mode,
      completedThroughHand: 0,
      trace: null,
      stats: null,
      integration: { decisions: 0, changedAction: 0, invalidOutput: 0 },
    };
  }
  // Never read or expose a model's live state during an active hand. These are
  // detached snapshots captured only after the public action log is complete.
  return copySerializable(snapshot);
}

/** Read-only profile and monitor status; it contains aggregate counts, not cards or hand records. */
export function readProfile(handle: SessionHandle): {
  handsTracked: number;
  tendencies: HeroTendencies;
  adaptation: ReturnType<typeof summarizeAdaptation>;
  detector: { threshold: number; active: boolean; events: DetectorEvent[]; latestSignal: Signal | null };
  rearmMonitor: { threshold: number; active: boolean; events: DetectorEvent[]; latestSignal: Signal | null };
} {
  const session = getSession(handle);
  return {
    handsTracked: session.raw.handsTracked,
    tendencies: { ...session.raw },
    adaptation: summarizeAdaptation(projectedTendencies(session), true),
    detector: {
      threshold: DETECTOR_THRESHOLD,
      active: session.gate.active,
      events: session.mainEvents.map((event) => ({ ...event })),
      latestSignal: session.latestSignals.main === null ? null : { ...session.latestSignals.main },
    },
    rearmMonitor: {
      threshold: DETECTOR_THRESHOLD,
      active: session.rearmGate.active,
      events: session.rearmEvents.map((event) => ({ ...event })),
      latestSignal: session.latestSignals.rearm === null ? null : { ...session.latestSignals.rearm },
    },
  };
}

/** Re-export the production legal action type for TypeScript callers. */
export type { PlayerAction };
