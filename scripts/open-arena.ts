import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
import { createRng, fullDeck, shuffle, type Rng } from '../src/core/cards';
import { Hand, type DecisionView, type PlayerAction, type Street } from '../src/game/engine';
import { BOTS, decide, type StyleId } from '../src/game/bots';
import {
  createOpenAgentMemory,
  decideOpenAgent,
  observeOpenAgentAction,
  type OpenAgentMemory,
  type OpenAgentVersion,
} from './open-arena/frozen-juryAgents-v1.0.1';

const ROOT = process.cwd();
const PROTOCOL_PATH = resolve(ROOT, 'docs/OPEN_ARENA.md');
const OUTPUT_DIR = resolve(ROOT, process.env.OPEN_ARENA_OUT ?? 'reports/open-arena');
const FREEZE_PATH = resolve(OUTPUT_DIR, 'freeze.json');
const RESULT_PATH = resolve(OUTPUT_DIR, 'results.json');
const PROGRESS_PATH = resolve(OUTPUT_DIR, 'run.log');

const BASE_SEED = 0x4f50454e;
const SESSION_REPLICATES_PER_PROFILE = 10;
const HANDS_PER_SESSION = 300;
const BOOTSTRAP_REPLICATES = 10_000;
const BOOTSTRAP_SEED = 0x53494d55;
const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const START_STACK = 100 * BIG_BLIND;
const TESTED_SEAT = 1;
const FOCAL_SEAT = 0;
const MAX_ACTIONS_PER_HAND = 400;

const PROFILES = ['station', 'rock', 'maniac', 'solid'] as const satisfies readonly StyleId[];
const ARMS = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'] as const;
export type Arm = (typeof ARMS)[number];

export interface FrozenSession {
  id: string;
  /** Used as the fixed bootstrap stratum. */
  group: string;
  /** Style of seat 0, which the Open agent may learn from. */
  focalProfile: StyleId;
  replicate: number;
  seed: number;
}

export type FieldPolicyProvider = (
  session: FrozenSession,
  seat: number,
  view: DecisionView,
  rng: Rng,
  handIndex?: number,
) => PlayerAction;

export type FieldPolicyProviders = Partial<Record<number, FieldPolicyProvider>>;

export interface CounterfactualTotals {
  decisions: number;
  learnedDifferentActionsFromEmptyMemory: number;
  learnedDifferentSizesFromEmptyMemory: number;
  openDifferentActionsFromSolid: number;
  openDifferentSizesFromSolid: number;
  openingBetOpportunities: number;
  learnedOpeningBetsDifferentFromEmptyMemory: number;
  openOpeningBetsDifferentFromSolid: number;
}

export interface SessionResult {
  sessionId: string;
  group: string;
  focalProfile: StyleId;
  replicate: number;
  seed: number;
  arm: Arm;
  hands: number;
  testedSeatBbPer100: number;
  observedFocalResponses: number;
  focalOffers: number;
  testedDecisions: number;
  decisionLatencyUs: number[];
  deckSequenceSha256: string;
  counterfactual: CounterfactualTotals | null;
}

export interface PairedMetricSession {
  sessionId: string;
  stratum: string;
  arms: Record<string, number>;
}

export interface SimultaneousInterval {
  mean: number;
  standardError: number;
  ci95Simultaneous: [number, number];
}

export interface PairedBootstrapResult {
  intervals: Record<string, SimultaneousInterval>;
  maxT95CriticalValue: number;
}

interface FreezeFile {
  schemaVersion: 1;
  repositoryHeadAtFreeze: string;
  worktreeHadChanges: boolean;
  frozenAt: string;
  protocolSha256: string;
  sourceSha256: Record<string, string>;
  constants: {
    baseSeed: number;
    sessionReplicatesPerProfile: number;
    handsPerSession: number;
    bootstrapReplicates: number;
    bootstrapSeed: number;
    arms: readonly Arm[];
    focalProfiles: typeof PROFILES;
    stackBigBlinds: number;
    smallBlind: number;
    bigBlind: number;
  };
  sessions: FrozenSession[];
}

interface RunFile {
  schemaVersion: 1;
  frozenPlanSha256: string;
  repositoryHeadAtFreeze: string;
  sourceSha256: Record<string, string>;
  method: string;
  completedSessions: number;
  handsPerPolicy: number;
  bootstrapReplicates: number;
  arms: Record<Arm, {
    meanBbPer100: number;
    medianDecisionLatencyUs: number | null;
    p95DecisionLatencyUs: number | null;
    focalOffers: number;
    learnedFocalResponses: number;
    counterfactual: CounterfactualTotals | null;
    sessions: number;
  }>;
  pairedDifferencesVsFixedSolid: Record<Exclude<Arm, 'fixed-solid'>, SimultaneousInterval>;
  maxT95CriticalValue: number;
  validations: {
    pairedDeckSequences: true;
    uniqueSessionSeeds: true;
    sixSeatHands: true;
    legalActions: true;
    zeroSumSettlement: true;
    everyPolicyPlayedEverySession: true;
    allOpenArmsLearnedFocalResponses: true;
    noCrossSessionMemory: true;
  };
  sessionResults: SessionResult[];
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function mixSeed(seed: number, index: number, stream: number): number {
  let value = (seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(stream + 1, 0x85ebca6b)) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return (value ^ (value >>> 16)) >>> 0;
}

function gitCommit(): string {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
}

function worktreeHadChanges(): boolean {
  return execFileSync('git', ['status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' }).trim().length > 0;
}

function sameAction(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function isAggressive(action: PlayerAction): boolean {
  return action.type === 'bet' || action.type === 'raise';
}

function lastOffer(hand: Hand, street: Street): { seat: number; type: 'bet' | 'raise' } | null {
  for (let index = hand.log.length - 1; index >= 0; index -= 1) {
    const item = hand.log[index];
    if (item === undefined || item.street !== street) continue;
    if (item.type === 'bet' || item.type === 'raise') return { seat: item.seat, type: item.type };
  }
  return null;
}

function decisionSeed(sessionSeed: number, handIndex: number, seat: number, ordinal: number): number {
  const seatOrdinal = Math.imul(seat + 1, 0x1f123bb5) ^ Math.imul(ordinal + 1, 0x5f356495);
  return mixSeed(sessionSeed, handIndex, seatOrdinal);
}

function createHand(sessionSeed: number, handIndex: number): { hand: Hand; deckDigest: string } {
  const deck = shuffle(fullDeck(), createRng(mixSeed(sessionSeed, handIndex, 1)));
  const button = handIndex % 6;
  const hand = new Hand({
    seats: Array.from({ length: 6 }, (_, seat) => ({ name: 'Seat ' + String(seat + 1), stack: START_STACK })),
    button,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    deck,
    rng: createRng(mixSeed(sessionSeed, handIndex, 2)),
  });
  return { hand, deckDigest: String(button) + ':' + deck.join(',') };
}

function updateLearning(
  view: DecisionView,
  action: PlayerAction,
  offer: { seat: number; type: 'bet' | 'raise' } | null,
  arm: Arm,
  memory: OpenAgentMemory | null,
  totals: Pick<SessionResult, 'observedFocalResponses' | 'focalOffers'>,
): void {
  if (!arm.startsWith('r') || memory === null || view.seat !== FOCAL_SEAT) return;
  if (offer?.seat !== TESTED_SEAT) return;
  totals.focalOffers += 1;
  if (view.toCall <= 0 || !view.legal.canRaise) return;
  if (action.type !== 'fold' && action.type !== 'call' && action.type !== 'raise') return;
  const priceToPot = view.toCall / Math.max(view.pot - view.toCall, view.bigBlind);
  observeOpenAgentAction(memory, view, action, { priceToPot, raiseAvailable: view.legal.canRaise });
  totals.observedFocalResponses += 1;
}

function heroCanRespond(hand: Hand): boolean {
  const focalSeat = hand.seats[FOCAL_SEAT];
  return focalSeat !== undefined && !focalSeat.folded && !focalSeat.allIn && focalSeat.stack > 0;
}

function runIntegrityChecks(): void {
  const makeHand = (seatStacks: number[], button: number): Hand => new Hand({
    seats: seatStacks.map((stack, seat) => ({ name: 'Check ' + String(seat), stack })),
    button,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    deck: fullDeck(),
    rng: createRng(21),
  });

  const foldedHero = makeHand(Array<number>(6).fill(START_STACK), 3);
  if (foldedHero.view().seat !== FOCAL_SEAT) throw new Error('Fold gate check failed to put the focal seat first');
  foldedHero.act({ type: 'fold' });
  if (heroCanRespond(foldedHero)) throw new Error('An already-folded focal seat must disable the Open policy');

  const allInHero = makeHand([1, START_STACK], 0);
  if (heroCanRespond(allInHero)) throw new Error('An already-all-in focal seat must disable the Open policy');

  const hand = makeHand([START_STACK, START_STACK], 0);
  hand.act({ type: 'call' });
  hand.act({ type: 'check' });
  hand.act({ type: 'bet', to: 20 });
  const targetView = hand.view();
  const offerBeforeRaise = lastOffer(hand, targetView.street);
  if (targetView.seat !== FOCAL_SEAT || offerBeforeRaise?.seat !== TESTED_SEAT) {
    throw new Error('Bet-to-raise test did not capture the tested offer before the focal action');
  }
  const memory = createOpenAgentMemory('r14');
  const raise: PlayerAction = { type: 'raise', to: 60 };
  hand.act(raise);
  updateLearning(
    targetView,
    raise,
    offerBeforeRaise,
    'r14-open',
    memory,
    { focalOffers: 0, observedFocalResponses: 0 },
  );
  if (memory.observations.length !== 1 || memory.observations[0]?.response !== 'raise') {
    throw new Error('The focal raise was not learned from the captured pre-action bet offer');
  }
}

function newCounterfactualTotals(): CounterfactualTotals {
  return {
    decisions: 0,
    learnedDifferentActionsFromEmptyMemory: 0,
    learnedDifferentSizesFromEmptyMemory: 0,
    openDifferentActionsFromSolid: 0,
    openDifferentSizesFromSolid: 0,
    openingBetOpportunities: 0,
    learnedOpeningBetsDifferentFromEmptyMemory: 0,
    openOpeningBetsDifferentFromSolid: 0,
  };
}

function counterfactualActions(
  version: OpenAgentVersion,
  view: DecisionView,
  rngSeed: number,
): { emptyMemory: PlayerAction; fixedSolid: PlayerAction } {
  const emptyMemory = createOpenAgentMemory(version);
  return {
    emptyMemory: decideOpenAgent(version, view, createRng(rngSeed), emptyMemory),
    fixedSolid: decide(BOTS.solid, view, createRng(rngSeed)),
  };
}

function recordCounterfactual(
  totals: CounterfactualTotals,
  view: DecisionView,
  learned: PlayerAction,
  comparisons: { emptyMemory: PlayerAction; fixedSolid: PlayerAction },
): void {
  totals.decisions += 1;
  if (!sameAction(learned, comparisons.emptyMemory)) totals.learnedDifferentActionsFromEmptyMemory += 1;
  if (
    isAggressive(learned) &&
    isAggressive(comparisons.emptyMemory) &&
    learned.to !== comparisons.emptyMemory.to
  ) totals.learnedDifferentSizesFromEmptyMemory += 1;
  if (!sameAction(learned, comparisons.fixedSolid)) totals.openDifferentActionsFromSolid += 1;
  if (
    isAggressive(learned) &&
    isAggressive(comparisons.fixedSolid) &&
    learned.to !== comparisons.fixedSolid.to
  ) totals.openDifferentSizesFromSolid += 1;

  if (view.street !== 'preflop' && view.currentBet === 0 && view.legal.canRaise && isAggressive(comparisons.fixedSolid)) {
    totals.openingBetOpportunities += 1;
    if (
      isAggressive(learned) &&
      isAggressive(comparisons.emptyMemory) &&
      learned.to !== comparisons.emptyMemory.to
    ) totals.learnedOpeningBetsDifferentFromEmptyMemory += 1;
    if (
      isAggressive(learned) &&
      learned.to !== comparisons.fixedSolid.to
    ) totals.openOpeningBetsDifferentFromSolid += 1;
  }
}

function defaultProvider(focalProfile: StyleId, seat: number): FieldPolicyProvider {
  const styles: Record<number, StyleId> = {
    [FOCAL_SEAT]: focalProfile,
    2: 'station',
    3: 'rock',
    4: 'maniac',
    5: 'solid',
  };
  const style = styles[seat];
  if (style === undefined) throw new Error('No fixed opponent style at seat ' + String(seat));
  return (_session, _seat, view, rng) => decide(BOTS[style], view, rng);
}

function armVersion(arm: Arm): OpenAgentVersion {
  if (arm === 'r14-open') return 'r14';
  if (arm === 'r15-open') return 'r15';
  if (arm === 'r16-open') return 'r16';
  throw new Error('The fixed arm has no Open agent version');
}

/**
 * Replays one policy for a paired session. Optional providers replace only non-tested seats.
 * Make a fresh provider set for every session and arm to avoid sharing simulated-player state.
 */
export function playSession(
  session: FrozenSession,
  arm: Arm,
  hands = HANDS_PER_SESSION,
  providers: FieldPolicyProviders = {},
): SessionResult {
  if (!Number.isInteger(hands) || hands < 2) throw new Error('A session needs at least two hands');
  const memory = arm.startsWith('r') ? createOpenAgentMemory(armVersion(arm)) : null;
  const counterfactual = arm.startsWith('r') ? newCounterfactualTotals() : null;
  const latency: number[] = [];
  const deckSequence = createHash('sha256');
  const totals = { observedFocalResponses: 0, focalOffers: 0 };
  const decisionCounts = Array<number>(6).fill(0);
  let testedDecisionCount = 0;
  let testedNetBigBlinds = 0;

  for (let handIndex = 0; handIndex < hands; handIndex += 1) {
    decisionCounts.fill(0);
    const { hand, deckDigest } = createHand(session.seed, handIndex);
    if (hand.seats.length !== 6 || new Set(hand.seats.flatMap((seat) => seat.hole)).size !== 12) {
      throw new Error('Invalid six-seat deal in ' + session.id + ', hand ' + String(handIndex));
    }
    deckSequence.update(deckDigest);
    let actions = 0;
    while (!hand.finished) {
      const view = hand.view();
      const seatIndex = view.seat;
      const ordinal = decisionCounts[seatIndex];
      if (ordinal === undefined) throw new Error('Decision seat is missing');
      decisionCounts[seatIndex] = ordinal + 1;
      const rngSeed = decisionSeed(session.seed, handIndex, seatIndex, ordinal);
      const rng = createRng(rngSeed);
      let action: PlayerAction;
      if (seatIndex === TESTED_SEAT) {
        testedDecisionCount += 1;
        const openGate = heroCanRespond(hand);
        if (arm.startsWith('r') && openGate && memory !== null && counterfactual !== null) {
          const start = performance.now();
          action = decideOpenAgent(armVersion(arm), view, rng, memory);
          latency.push((performance.now() - start) * 1000);
          const comparisons = counterfactualActions(armVersion(arm), view, rngSeed);
          recordCounterfactual(counterfactual, view, action, comparisons);
        } else {
          const start = performance.now();
          action = decide(BOTS.solid, view, rng);
          latency.push((performance.now() - start) * 1000);
        }
      } else {
        const provider = providers[seatIndex] ?? defaultProvider(session.focalProfile, seatIndex);
        action = provider(session, seatIndex, view, rng, handIndex);
      }
      const preActionView = seatIndex === FOCAL_SEAT ? view : null;
      const offerBeforeAction = seatIndex === FOCAL_SEAT ? lastOffer(hand, view.street) : null;
      hand.act(action);
      if (preActionView !== null) updateLearning(preActionView, action, offerBeforeAction, arm, memory, totals);
      actions += 1;
      if (actions > MAX_ACTIONS_PER_HAND) {
        throw new Error('Hand exceeded action limit in ' + session.id + ', hand ' + String(handIndex));
      }
    }
    const netTotal = hand.seats.reduce((_sum, _seat, index) => _sum + hand.net(index), 0);
    if (netTotal !== 0) throw new Error('Non-zero-sum hand settlement in ' + session.id);
    testedNetBigBlinds += hand.net(TESTED_SEAT) / BIG_BLIND;
  }

  if (latency.length !== testedDecisionCount || testedDecisionCount === 0) {
    throw new Error('Incomplete tested-seat timing in ' + session.id);
  }
  return {
    sessionId: session.id,
    group: session.group,
    focalProfile: session.focalProfile,
    replicate: session.replicate,
    seed: session.seed,
    arm,
    hands,
    testedSeatBbPer100: (testedNetBigBlinds / hands) * 100,
    observedFocalResponses: totals.observedFocalResponses,
    focalOffers: totals.focalOffers,
    testedDecisions: testedDecisionCount,
    decisionLatencyUs: latency,
    deckSequenceSha256: deckSequence.digest('hex'),
    counterfactual,
  };
}

function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleSd(values: readonly number[]): number {
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function nearestRank(values: readonly number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(percentile * sorted.length));
  return sorted[rank - 1] as number;
}

/** Paired session bootstrap stratified by the supplied groups, with max-|t| familywise intervals. */
export function pairedBootstrapMaxT(
  sessions: readonly PairedMetricSession[],
  contrasts: readonly string[],
  baseline: string,
  replicates = BOOTSTRAP_REPLICATES,
  seed = BOOTSTRAP_SEED,
): PairedBootstrapResult {
  if (sessions.length < 2 || contrasts.length < 1) throw new Error('Bootstrap needs paired sessions and contrasts');
  const groups = new Map<string, PairedMetricSession[]>();
  for (const session of sessions) {
    const group = groups.get(session.stratum) ?? [];
    group.push(session);
    groups.set(session.stratum, group);
  }
  if ([...groups.values()].some((group) => group.length < 2)) throw new Error('Every bootstrap stratum needs at least two sessions');
  const strataCount = sessions.length;
  const paired: Record<string, Map<string, number[]>> = Object.fromEntries(contrasts.map((arm) => {
    const differences = new Map<string, number[]>();
    for (const session of sessions) {
      const armValue = session.arms[arm];
      const baselineValue = session.arms[baseline];
      if (armValue === undefined || baselineValue === undefined) throw new Error('An arm is missing a paired session result');
      const values = differences.get(session.stratum) ?? [];
      values.push(armValue - baselineValue);
      differences.set(session.stratum, values);
    }
    return [arm, differences];
  })) as Record<string, Map<string, number[]>>;

  const stratifiedStatistics = (byStratum: ReadonlyMap<string, readonly number[]>): { mean: number; standardError: number } => {
    let estimate = 0;
    let variance = 0;
    for (const [stratum, values] of byStratum) {
      const population = groups.get(stratum);
      if (population === undefined || values.length < 2) throw new Error('A bootstrap stratum is missing or too small');
      const weight = population.length / strataCount;
      estimate += weight * mean(values);
      variance += weight * weight * sampleSd(values) ** 2 / values.length;
    }
    return { mean: estimate, standardError: Math.sqrt(variance) };
  };
  const observed = Object.fromEntries(contrasts.map((arm) => [arm, stratifiedStatistics(paired[arm] as Map<string, number[]>)])) as
    Record<string, { mean: number; standardError: number }>;
  const rng = createRng(seed);
  const maximumT: number[] = [];
  const indexedGroups = [...groups.values()];
  for (let replicate = 0; replicate < replicates; replicate += 1) {
    const selectedByArm = Object.fromEntries(contrasts.map((arm) => [arm, new Map<string, number[]>()])) as
      Record<string, Map<string, number[]>>;
    for (let groupIndex = 0; groupIndex < indexedGroups.length; groupIndex += 1) {
      const group = indexedGroups[groupIndex];
      if (group === undefined) throw new Error('A bootstrap stratum is missing');
      const stratum = group[0]?.stratum;
      if (stratum === undefined) throw new Error('A bootstrap stratum has no name');
      const valuesByArm = Object.fromEntries(contrasts.map((arm) => [arm, [] as number[]])) as
        Record<string, number[]>;
      for (let draw = 0; draw < group.length; draw += 1) {
        const item = group[Math.floor(rng() * group.length)];
        if (item === undefined) throw new Error('Bootstrap did not select a row');
        for (const arm of contrasts) {
          const armValue = item.arms[arm];
          const baselineValue = item.arms[baseline];
          if (armValue === undefined || baselineValue === undefined) throw new Error('Bootstrap pair is missing');
          (valuesByArm[arm] as number[]).push(armValue - baselineValue);
        }
      }
      for (const arm of contrasts) selectedByArm[arm]?.set(stratum, valuesByArm[arm] as number[]);
    }
    let maxT = 0;
    for (const arm of contrasts) {
      const sampled = stratifiedStatistics(selectedByArm[arm] as Map<string, number[]>);
      const reference = observed[arm];
      if (reference === undefined) throw new Error('An observed contrast is missing');
      if (sampled.standardError > 0) {
        maxT = Math.max(maxT, Math.abs((sampled.mean - reference.mean) / sampled.standardError));
      }
    }
    maximumT.push(maxT);
  }
  const critical = nearestRank(maximumT, 0.95);
  const intervals = Object.fromEntries(contrasts.map((arm) => {
    const estimate = observed[arm];
    if (estimate === undefined) throw new Error('The observed paired estimate is missing');
    return [arm, {
      mean: estimate.mean,
      standardError: estimate.standardError,
      ci95Simultaneous: [
        estimate.mean - critical * estimate.standardError,
        estimate.mean + critical * estimate.standardError,
      ] as [number, number],
    }];
  }));
  return { intervals, maxT95CriticalValue: critical };
}

export function aggregatePolicySessions(results: readonly SessionResult[], arm: Arm) {
  const rows = results.filter((result) => result.arm === arm);
  const latencies = rows.flatMap((result) => result.decisionLatencyUs);
  const counters = rows.map((result) => result.counterfactual).filter((value): value is CounterfactualTotals => value !== null);
  const totalCounters = counters.length === 0 ? null : counters.reduce((total, current) => ({
    decisions: total.decisions + current.decisions,
    learnedDifferentActionsFromEmptyMemory: total.learnedDifferentActionsFromEmptyMemory + current.learnedDifferentActionsFromEmptyMemory,
    learnedDifferentSizesFromEmptyMemory: total.learnedDifferentSizesFromEmptyMemory + current.learnedDifferentSizesFromEmptyMemory,
    openDifferentActionsFromSolid: total.openDifferentActionsFromSolid + current.openDifferentActionsFromSolid,
    openDifferentSizesFromSolid: total.openDifferentSizesFromSolid + current.openDifferentSizesFromSolid,
    openingBetOpportunities: total.openingBetOpportunities + current.openingBetOpportunities,
    learnedOpeningBetsDifferentFromEmptyMemory: total.learnedOpeningBetsDifferentFromEmptyMemory + current.learnedOpeningBetsDifferentFromEmptyMemory,
    openOpeningBetsDifferentFromSolid: total.openOpeningBetsDifferentFromSolid + current.openOpeningBetsDifferentFromSolid,
  }), newCounterfactualTotals());
  return {
    meanBbPer100: mean(rows.map((result) => result.testedSeatBbPer100)),
    medianDecisionLatencyUs: latencies.length === 0 ? null : nearestRank(latencies, 0.5),
    p95DecisionLatencyUs: latencies.length === 0 ? null : nearestRank(latencies, 0.95),
    focalOffers: rows.reduce((sum, result) => sum + result.focalOffers, 0),
    learnedFocalResponses: rows.reduce((sum, result) => sum + result.observedFocalResponses, 0),
    counterfactual: totalCounters,
    sessions: rows.length,
  };
}

async function sourceCommitPolicyHash(): Promise<string> {
  const frozenSource = await readFile(resolve(ROOT, 'scripts/open-arena/frozen-juryAgents-v1.0.1.ts'));
  const publicSource = execFileSync(
    'git',
    ['show', '5807d3dc435917b8eab30f532e5a0f0fbb239775:src/game/juryAgents.ts'],
    { cwd: ROOT },
  );
  const normalized = publicSource
    .toString()
    .replace("'../core/cards'", "'../../src/core/cards'")
    .replace("'./bots'", "'../../src/game/bots'")
    .replace("'./engine'", "'../../src/game/engine'");
  if (!frozenSource.equals(Buffer.from(normalized))) throw new Error('Frozen Open agent source differs from public v1.0.1');
  return sha256(publicSource);
}

async function sourceHashes(): Promise<Record<string, string>> {
  const paths = [
    'scripts/open-arena.ts',
    'scripts/open-arena/frozen-juryAgents-v1.0.1.ts',
    'src/game/bots.ts',
    'src/game/engine.ts',
    'src/core/cards.ts',
    'src/core/evaluate.ts',
    'src/core/equity.ts',
    'docs/OPEN_ARENA.md',
  ];
  const hashes = Object.fromEntries(
    await Promise.all(paths.map(async (path) => [path, sha256(await readFile(resolve(ROOT, path)))] as const)),
  );
  hashes['tagged-public-juryAgents.ts'] = await sourceCommitPolicyHash();
  return hashes;
}

function sessionsForMain(): FrozenSession[] {
  const sessions: FrozenSession[] = [];
  for (let profileIndex = 0; profileIndex < PROFILES.length; profileIndex += 1) {
    const focalProfile = PROFILES[profileIndex];
    if (focalProfile === undefined) throw new Error('The focal profile is missing');
    for (let replicate = 0; replicate < SESSION_REPLICATES_PER_PROFILE; replicate += 1) {
      const seed = mixSeed(BASE_SEED, replicate, profileIndex + 10);
      sessions.push({
        id: focalProfile + '-' + String(replicate + 1).padStart(2, '0'),
        group: focalProfile,
        focalProfile,
        replicate,
        seed,
      });
    }
  }
  return sessions;
}

async function freeze(): Promise<void> {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const plan: FreezeFile = {
    schemaVersion: 1,
    repositoryHeadAtFreeze: gitCommit(),
    worktreeHadChanges: worktreeHadChanges(),
    frozenAt: new Date().toISOString(),
    protocolSha256: sha256(await readFile(PROTOCOL_PATH)),
    sourceSha256: await sourceHashes(),
    constants: {
      baseSeed: BASE_SEED,
      sessionReplicatesPerProfile: SESSION_REPLICATES_PER_PROFILE,
      handsPerSession: HANDS_PER_SESSION,
      bootstrapReplicates: BOOTSTRAP_REPLICATES,
      bootstrapSeed: BOOTSTRAP_SEED,
      arms: ARMS,
      focalProfiles: PROFILES,
      stackBigBlinds: START_STACK / BIG_BLIND,
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
    },
    sessions: sessionsForMain(),
  };
  await writeFile(FREEZE_PATH, JSON.stringify(plan, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write('Frozen ' + String(plan.sessions.length) + ' sessions x ' + String(HANDS_PER_SESSION) + ' hands x ' + String(ARMS.length) + ' policies.\n');
  process.stdout.write('Plan: ' + FREEZE_PATH + '\n');
}

async function runFrozen(): Promise<void> {
  const freeze = JSON.parse(await readFile(FREEZE_PATH, 'utf8')) as FreezeFile;
  if (freeze.schemaVersion !== 1) throw new Error('Unsupported frozen plan version');
  const currentHashes = await sourceHashes();
  if (JSON.stringify(currentHashes) !== JSON.stringify(freeze.sourceSha256)) {
    throw new Error('The frozen protocol or benchmark sources changed after preregistration');
  }
  if (sha256(await readFile(PROTOCOL_PATH)) !== freeze.protocolSha256) throw new Error('Frozen protocol text changed');
  const results: SessionResult[] = [];
  let completed = 0;
  for (const session of freeze.sessions) {
    const paired = ARMS.map((arm) => playSession(session, arm));
    const expectedDeckHash = paired[0]?.deckSequenceSha256;
    if (expectedDeckHash === undefined || paired.some((row) => row.deckSequenceSha256 !== expectedDeckHash)) {
      throw new Error('Paired policies did not receive identical decks in ' + session.id);
    }
    if (paired.some((row) => row.hands !== HANDS_PER_SESSION)) throw new Error('A policy arm is missing hands in ' + session.id);
    results.push(...paired);
    completed += 1;
    const line = String(completed) + '/' + String(freeze.sessions.length) + ' sessions complete (' + session.id + ')';
    process.stdout.write(line + '\n');
    await appendFile(PROGRESS_PATH, line + '\n', { flag: 'a' });
  }

  const pairedMetrics: PairedMetricSession[] = freeze.sessions.map((session) => {
    const own = results.filter((row) => row.sessionId === session.id);
    return {
      sessionId: session.id,
      stratum: session.group,
      arms: Object.fromEntries(own.map((row) => [row.arm, row.testedSeatBbPer100])),
    };
  });
  const bootstrap = pairedBootstrapMaxT(
    pairedMetrics,
    ['r14-open', 'r15-open', 'r16-open'],
    'fixed-solid',
  );
  const armResults = Object.fromEntries(ARMS.map((arm) => [arm, aggregatePolicySessions(results, arm)])) as RunFile['arms'];
  for (const arm of ['r14-open', 'r15-open', 'r16-open'] as const) {
    if (armResults[arm].learnedFocalResponses === 0) throw new Error(arm + ' observed no focal responses');
  }
  const uniqueSessionSeeds = new Set(freeze.sessions.map((session) => session.seed)).size === freeze.sessions.length;
  const everyPolicyPlayedEverySession = results.length === freeze.sessions.length * ARMS.length &&
    freeze.sessions.every((session) => ARMS.every((arm) =>
      results.filter((row) => row.sessionId === session.id && row.arm === arm).length === 1));
  if (!uniqueSessionSeeds) throw new Error('The frozen session seeds are not unique');
  if (!everyPolicyPlayedEverySession) throw new Error('A policy did not complete exactly one paired run per session');
  const run: RunFile = {
    schemaVersion: 1,
    frozenPlanSha256: sha256(await readFile(FREEZE_PATH)),
    repositoryHeadAtFreeze: freeze.repositoryHeadAtFreeze,
    sourceSha256: freeze.sourceSha256,
    method: 'Matched 6-max sessions; fixed Solid seat baseline; one focal fixed-style player; public 1.0.1 Open source; isolated random streams by hand, seat, and decision ordinal; paired, stratified, session-cluster bootstrap with max-t simultaneous 95% intervals across three contrasts.',
    completedSessions: freeze.sessions.length,
    handsPerPolicy: freeze.sessions.length * HANDS_PER_SESSION,
    bootstrapReplicates: BOOTSTRAP_REPLICATES,
    arms: armResults,
    pairedDifferencesVsFixedSolid: bootstrap.intervals as RunFile['pairedDifferencesVsFixedSolid'],
    maxT95CriticalValue: bootstrap.maxT95CriticalValue,
    validations: {
      pairedDeckSequences: true,
      uniqueSessionSeeds: true,
      sixSeatHands: true,
      legalActions: true,
      zeroSumSettlement: true,
      everyPolicyPlayedEverySession: true,
      allOpenArmsLearnedFocalResponses: true,
      noCrossSessionMemory: true,
    },
    sessionResults: results,
  };
  await writeFile(RESULT_PATH, JSON.stringify(run, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write('Results: ' + RESULT_PATH + '\n');
  for (const arm of ARMS) process.stdout.write(arm + ' ' + armResults[arm].meanBbPer100.toFixed(2) + ' bb/100\n');
  for (const arm of ['r14-open', 'r15-open', 'r16-open'] as const) {
    const interval = bootstrap.intervals[arm];
    if (interval === undefined) throw new Error('A paired interval was not calculated');
    process.stdout.write(
      arm + ' - fixed Solid ' + interval.mean.toFixed(2) +
      ' [' + interval.ci95Simultaneous[0].toFixed(2) + ', ' +
      interval.ci95Simultaneous[1].toFixed(2) + ']\n',
    );
  }
}

async function main(): Promise<void> {
  if (process.argv[2] === 'freeze') {
    runIntegrityChecks();
    return freeze();
  }
  if (process.argv[2] === 'run') {
    runIntegrityChecks();
    return runFrozen();
  }
  throw new Error('Use: pnpm exec tsx scripts/open-arena.ts freeze|run');
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error: unknown) => {
    process.stderr.write((error instanceof Error ? error.stack ?? error.message : String(error)) + '\n');
    process.exitCode = 1;
  });
}
