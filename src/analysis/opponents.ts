import { allHandClasses, chenScore, combosOf } from '../core/hands';
import { classifyMadeHand } from '../core/madeHand';
import { openSeatFor, type OpenSeat } from '../core/schema';
import { BOTS, type StyleProfile } from '../game/bots';
import type { Street } from '../game/engine';
import type { HandRecord } from '../game/record';
import { Ledger } from './ledger';
import { isSyntheticDemo } from './demoHistory';
import { parsePokerStars, type SkipReason } from './pokerstars';
import { SAMPLE_POKERSTARS_PACKS, type SamplePokerStarsPack } from './samplePacks';

export { SAMPLE_POKERSTARS_PACKS, type SamplePokerStarsPack };

/** A share in whole percent, or null when the player never had the chance to show it. */
export type ObservedPct = number | null;

export interface OpponentStats {
  handsPlayedPct: ObservedPct;
  raisedPreFlopPct: ObservedPct;
  reRaisePct: ObservedPct;
  postFlopBetPct: ObservedPct;
  callDownPct: ObservedPct;
  avgBetPotPct: ObservedPct;
  /** How many chances each share is measured on. Absent in twins saved before it was recorded. */
  chances?: OpponentChances;
}

export interface OpponentChances {
  handsPlayed: number;
  raisedPreFlop: number;
  reRaise: number;
  postFlopBet: number;
  callDown: number;
  avgBetPot: number;
}

/** Fewer chances than this and a share is shown as "not enough hands" instead of a bar. */
export const MIN_CHANCES_SHOWN = 5;

export interface ClonedOpponentProfile {
  id: string;
  name: string;
  source: 'pokerstars' | 'sample_pack';
  handsObserved: number;
  styleLabel: string;
  profile: StyleProfile;
  stats: OpponentStats;
  readSummary: string;
  createdAt: number;
}

export interface PlayerBehaviorCounts {
  name: string;
  handsObserved: number;
  handsWithVpip: number;
  handsWithPfr: number;
  openOpp: Record<OpenSeat, number>;
  openEnter: Record<OpenSeat, number>;
  openRaise: number;
  faceRaiseOpp: number;
  reraiseCount: number;
  continueVsRaise: number;
  faceReraiseOpp: number;
  continueVsReraise: number;
  postCheckedToOpp: number;
  postBetWhenCheckedTo: number;
  postFaceBetOpp: number;
  postCallWhenFacingBet: number;
  postRaiseWhenFacingBet: number;
  betRatioSum: number;
  betRatioCount: number;
  revealedPostBetSamples: number;
  revealedWeakPostBets: number;
}

const TOTAL_COMBOS = 1326;
const M_PRIOR = 12;
const M_SIZE = 8;
const R0_BET_SIZE = 0.66;
const P0_RAISE_ENTRY = 0.85;
const P0_POST_BET = 0.38;
const P0_POST_CALL = 0.42;
const P0_POST_RAISE = 0.1;

const BOARD_CARDS: Record<Exclude<Street, 'preflop'>, number> = { flop: 3, turn: 4, river: 5 };

interface ChenBucket {
  score: number;
  cumShare: number;
}

const CHEN_BUCKETS: readonly ChenBucket[] = (() => {
  const byScore = new Map<number, number>();
  for (const handClass of allHandClasses()) {
    const score = chenScore(handClass);
    byScore.set(score, (byScore.get(score) ?? 0) + combosOf(handClass));
  }
  const scores = [...byScore.keys()].sort((a, b) => b - a);
  let cumulative = 0;
  return scores.map((score) => {
    cumulative += byScore.get(score) ?? 0;
    return { score, cumShare: cumulative / TOTAL_COMBOS };
  });
})();

function chenShareAt(threshold: number): number {
  let share = 0;
  for (const bucket of CHEN_BUCKETS) {
    if (bucket.score >= threshold) share = bucket.cumShare;
  }
  return share;
}

const P0_OPEN: Record<OpenSeat, number> = {
  early: chenShareAt(BOTS.solid.profile.enter.early),
  middle: chenShareAt(BOTS.solid.profile.enter.middle),
  late: chenShareAt(BOTS.solid.profile.enter.late),
};
const GLOBAL_OPEN_CENTER = (P0_OPEN.early + P0_OPEN.middle + P0_OPEN.late) / 3;
const P0_CALL_RAISE = chenShareAt(BOTS.solid.profile.callRaise);
const P0_RERAISE = chenShareAt(BOTS.solid.profile.reraise);
const P0_CALL_RERAISE = chenShareAt(BOTS.solid.profile.callReraise);

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const roundPct = (num: number, den: number): ObservedPct => (den > 0 ? Math.round(clamp(num / den, 0, 1) * 100) : null);
const atLeast = (value: ObservedPct, threshold: number): boolean => value !== null && value >= threshold;
const atMost = (value: ObservedPct, threshold: number): boolean => value !== null && value <= threshold;

/**
 * Combo-weighted Chen score threshold Q_Chen(1 - q) whose cumulative hand share
 * is closest to the target play fraction `keepShare` in [0, 1].
 */
export function chenQuantile(keepShare: number): number {
  const target = clamp(keepShare, 0.001, 0.999);
  let bestScore = CHEN_BUCKETS[0]?.score ?? 12;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const bucket of CHEN_BUCKETS) {
    const distance = Math.abs(bucket.cumShare - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestScore = bucket.score;
    }
  }
  return bestScore;
}

export function createBehaviorCounts(name: string): PlayerBehaviorCounts {
  return {
    name,
    handsObserved: 0,
    handsWithVpip: 0,
    handsWithPfr: 0,
    openOpp: { early: 0, middle: 0, late: 0 },
    openEnter: { early: 0, middle: 0, late: 0 },
    openRaise: 0,
    faceRaiseOpp: 0,
    reraiseCount: 0,
    continueVsRaise: 0,
    faceReraiseOpp: 0,
    continueVsReraise: 0,
    postCheckedToOpp: 0,
    postBetWhenCheckedTo: 0,
    postFaceBetOpp: 0,
    postCallWhenFacingBet: 0,
    postRaiseWhenFacingBet: 0,
    betRatioSum: 0,
    betRatioCount: 0,
    revealedPostBetSamples: 0,
    revealedWeakPostBets: 0,
  };
}

function getOrCreateCounts(map: Map<string, PlayerBehaviorCounts>, name: string): PlayerBehaviorCounts {
  const existing = map.get(name);
  if (existing !== undefined) return existing;
  const created = createBehaviorCounts(name);
  map.set(name, created);
  return created;
}

/**
 * Scans all seats across finished hand records and accumulates per-player
 * opportunity and action counts across all seven behavioral axes.
 */
export function extractPlayerBehaviors(
  records: readonly HandRecord[],
  options: { excludeHero?: boolean } = {},
): PlayerBehaviorCounts[] {
  const excludeHero = options.excludeHero ?? true;
  const byName = new Map<string, PlayerBehaviorCounts>();

  for (const record of records) {
    const seatCount = record.seats.length;
    if (seatCount < 2 || record.bigBlind <= 0) continue;

    const seatCounts = record.seats.map((seat, index) => {
      if (excludeHero && index === record.heroSeat) return null;
      const entry = getOrCreateCounts(byName, seat.name);
      entry.handsObserved += 1;
      return entry;
    });

    const handVpip = new Array<boolean>(seatCount).fill(false);
    const handPfr = new Array<boolean>(seatCount).fill(false);
    const ledger = new Ledger(record);
    let currentBet = record.bigBlind;
    let preflopRaises = 0;

    for (const action of record.actions) {
      if (action.seat < 0 || action.seat >= seatCount) continue;
      if (ledger.enter(action.street)) currentBet = 0;

      const isAggressive = action.type === 'bet' || action.type === 'raise';
      const isCall = action.type === 'call';
      const counts = seatCounts[action.seat] ?? null;
      const seatInfo = record.seats[action.seat];

      if (action.type !== 'post' && counts !== null && seatInfo !== undefined) {
        const toCall = ledger.toCall(action.seat, currentBet);

        if (ledger.street === 'preflop') {
          if (isCall || isAggressive) handVpip[action.seat] = true;
          if (isAggressive) handPfr[action.seat] = true;

          if (preflopRaises === 0) {
            if (toCall > 0 || isAggressive) {
              const openSeat = openSeatFor(seatInfo.position);
              counts.openOpp[openSeat] += 1;
              if (isCall || isAggressive) counts.openEnter[openSeat] += 1;
              if (isAggressive) counts.openRaise += 1;
            }
          } else if (preflopRaises === 1 && toCall > 0) {
            counts.faceRaiseOpp += 1;
            if (isAggressive) {
              counts.reraiseCount += 1;
              counts.continueVsRaise += 1;
            } else if (isCall) {
              counts.continueVsRaise += 1;
            }
          } else if (preflopRaises >= 2 && toCall > 0) {
            counts.faceReraiseOpp += 1;
            if (isCall || isAggressive) counts.continueVsReraise += 1;
          }
        } else if (toCall === 0) {
          counts.postCheckedToOpp += 1;
          if (isAggressive) {
            counts.postBetWhenCheckedTo += 1;
            if (ledger.pot > 0 && action.amount > 0) {
              counts.betRatioSum += clamp(action.amount / ledger.pot, 0.2, 1.5);
              counts.betRatioCount += 1;
            }
            const revealedCards = record.revealed?.[action.seat];
            const boardNeeded = BOARD_CARDS[ledger.street];
            if (revealedCards != null && record.board.length >= boardNeeded) {
              const made = classifyMadeHand(revealedCards, record.board.slice(0, boardNeeded));
              counts.revealedPostBetSamples += 1;
              if (made === 'nothing') counts.revealedWeakPostBets += 1;
            }
          }
        } else {
          counts.postFaceBetOpp += 1;
          if (isCall) counts.postCallWhenFacingBet += 1;
          else if (isAggressive) counts.postRaiseWhenFacingBet += 1;
        }
      }

      ledger.apply(action);
      if (action.to > currentBet) currentBet = action.to;
      if (ledger.street === 'preflop' && isAggressive) preflopRaises += 1;
    }

    for (let seat = 0; seat < seatCount; seat += 1) {
      const counts = seatCounts[seat] ?? null;
      if (counts === null) continue;
      if (handVpip[seat]) counts.handsWithVpip += 1;
      if (handPfr[seat]) counts.handsWithPfr += 1;
    }
  }

  return [...byName.values()];
}

/** Shown only when it rests on enough chances; twins saved before chances were recorded keep their shares. */
function trusted(value: ObservedPct, chances: number | undefined): ObservedPct {
  return chances === undefined || chances >= MIN_CHANCES_SHOWN ? value : null;
}

/** The shares a sentence may quote: the ones a bar would show. */
function trustedStats(stats: OpponentStats, handsObserved: number): OpponentStats {
  const chances = stats.chances;
  return {
    ...stats,
    handsPlayedPct: trusted(stats.handsPlayedPct, chances?.handsPlayed ?? handsObserved),
    raisedPreFlopPct: trusted(stats.raisedPreFlopPct, chances?.raisedPreFlop ?? handsObserved),
    reRaisePct: trusted(stats.reRaisePct, chances?.reRaise),
    postFlopBetPct: trusted(stats.postFlopBetPct, chances?.postFlopBet),
    callDownPct: trusted(stats.callDownPct, chances?.callDown),
    avgBetPotPct: trusted(stats.avgBetPotPct, chances?.avgBetPot),
  };
}

/** Below this many hands no style is named: the label would only repeat the starting guess. */
export const MIN_HANDS_FOR_STYLE = MIN_CHANCES_SHOWN;
export const TOO_FEW_HANDS_LABEL = 'Too few hands';

function classifyStyleLabel(profile: StyleProfile, raw: OpponentStats, handsObserved: number): string {
  if (handsObserved < MIN_HANDS_FOR_STYLE) return TOO_FEW_HANDS_LABEL;
  const stats = trustedStats(raw, handsObserved);
  const avgEnter = (profile.enter.early + profile.enter.middle + profile.enter.late) / 3;
  const playsWide = avgEnter <= 6.2 || atLeast(stats.handsPlayedPct, 34);
  const playsTight = avgEnter >= 7.8 || atMost(stats.handsPlayedPct, 18);
  const veryAggressive =
    profile.bluff >= 0.21 ||
    profile.valueThreshold <= 0.63 ||
    profile.reraise <= 10 ||
    (atLeast(stats.raisedPreFlopPct, 28) && atLeast(stats.postFlopBetPct, 55));
  const passiveCaller = profile.callMargin <= 0.05 || (profile.raiseEntry <= 0.55 && profile.bluff <= 0.1);

  if (playsTight && !veryAggressive && profile.bluff <= 0.13) return 'Cautious';
  if (playsWide && veryAggressive) return 'Pressure Player';
  if (veryAggressive) return 'Aggressive';
  if (playsWide || passiveCaller) return 'Loose Caller';
  return 'Balanced';
}

/** "Plays 50% of hands and calls 86% of bets after the flop": only the parts with enough chances. */
function observed(parts: readonly (string | null)[]): string {
  const kept = parts.filter((part): part is string => part !== null);
  if (kept.length === 0) return '';
  const sentence = kept.join(' and ');
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}. `;
}

const part = (value: ObservedPct, text: (pct: string) => string): string | null => (value === null ? null : text(`${String(value)}%`));

function buildReadSummary(styleLabel: string, raw: OpponentStats, handsObserved: number): string {
  if (styleLabel === TOO_FEW_HANDS_LABEL) {
    return `Only ${String(handsObserved)} ${handsObserved === 1 ? 'hand' : 'hands'} seen: too few to read a style yet.`;
  }
  const stats = trustedStats(raw, handsObserved);
  const plays = part(stats.handsPlayedPct, (pct) => `plays ${pct} of hands`);
  switch (styleLabel) {
    case 'Loose Caller':
      return `${observed([plays, part(stats.callDownPct, (pct) => `calls ${pct} of bets after the flop`)])}Bet your good hands and bluff less.`;
    case 'Pressure Player':
      return `${observed([plays, part(stats.postFlopBetPct, (pct) => `bets ${pct} of the time when checked to`)])}Check your strong hands and let them bet, and call more often with a good pair.`;
    case 'Aggressive':
      return `${observed([
        part(stats.raisedPreFlopPct, (pct) => `raises ${pct} of hands before the flop`),
        part(stats.postFlopBetPct, (pct) => `bets ${pct} of the time after it`),
      ])}Let them bet into your strong pairs and bluff them less.`;
    case 'Cautious':
      return `${observed([part(stats.handsPlayedPct, (pct) => `plays only ${pct} of hands, mostly strong ones`)])}Bet small pots often, and fold middling hands to their big raises.`;
    default:
      return `${observed([
        plays,
        part(stats.raisedPreFlopPct, (pct) => `raises ${pct} before the flop`),
        part(stats.postFlopBetPct, (pct) => `bets ${pct} of the time after it`),
      ])}Play your usual starting hands.`;
  }
}

/** The style name for a twin, from its numbers now: twins saved earlier may carry a name from too few hands. */
export function styleLabelOf(opponent: ClonedOpponentProfile): string {
  return classifyStyleLabel(opponent.profile, opponent.stats, opponent.handsObserved);
}

/** The read sentence for a twin, rebuilt from its numbers, so it never quotes a share from too few chances. */
export function readSummaryOf(opponent: ClonedOpponentProfile): string {
  return buildReadSummary(styleLabelOf(opponent), opponent.stats, opponent.handsObserved);
}

function slugId(name: string, source: 'pokerstars' | 'sample_pack'): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${source === 'sample_pack' ? 'sample' : 'ps'}-${cleaned || 'player'}`;
}

/**
 * Synthesizes a Bayesian smoothed StyleProfile and plain-English scouting card
 * from a player's extracted behavioral counts using Beta-Binomial posteriors (M = 12).
 */
export function synthesizeOpponentProfile(
  counts: PlayerBehaviorCounts,
  options: { id?: string; source?: 'pokerstars' | 'sample_pack'; createdAt?: number } = {},
): ClonedOpponentProfile {
  const source = options.source ?? 'pokerstars';
  const openOppTotal = counts.openOpp.early + counts.openOpp.middle + counts.openOpp.late;
  const openEnterTotal = counts.openEnter.early + counts.openEnter.middle + counts.openEnter.late;
  const globalVpipHat = (M_PRIOR * GLOBAL_OPEN_CENTER + openEnterTotal) / (M_PRIOR + openOppTotal);
  const globalRatio = globalVpipHat / GLOBAL_OPEN_CENTER;

  const enterFor = (seat: OpenSeat): number => {
    const opp = counts.openOpp[seat];
    const entered = counts.openEnter[seat];
    let prior = P0_OPEN[seat];
    if (opp < 3 && openOppTotal > 0) {
      const pooledPrior = clamp(prior * globalRatio, 0.03, 0.85);
      prior = lerp(prior, pooledPrior, 1 - opp / 3);
    }
    const hatVpip = (M_PRIOR * prior + entered) / (M_PRIOR + opp);
    return clamp(chenQuantile(hatVpip), 1, 16);
  };

  const raiseEntry = clamp((M_PRIOR * P0_RAISE_ENTRY + counts.openRaise) / (M_PRIOR + openEnterTotal), 0.05, 1);
  const hat3bet = (M_PRIOR * P0_RERAISE + counts.reraiseCount) / (M_PRIOR + counts.faceRaiseOpp);
  const hatCont = (M_PRIOR * P0_CALL_RAISE + counts.continueVsRaise) / (M_PRIOR + counts.faceRaiseOpp);
  const reraise = clamp(chenQuantile(hat3bet), 7, 16);
  const callRaise = clamp(chenQuantile(Math.max(hatCont, hat3bet)), 1, 16);

  const hatCont3bet = (M_PRIOR * P0_CALL_RERAISE + counts.continueVsReraise) / (M_PRIOR + counts.faceReraiseOpp);
  const callReraise = clamp(chenQuantile(hatCont3bet), 8, 16);

  const hatBet = (M_PRIOR * P0_POST_BET + counts.postBetWhenCheckedTo) / (M_PRIOR + counts.postCheckedToOpp);
  const deltaBet = hatBet - P0_POST_BET;
  const valueThreshold = clamp(0.7 - 0.45 * deltaBet, 0.55, 0.85);
  const baseBluff = clamp(0.12 + 0.55 * deltaBet, 0.02, 0.42);
  const bluff =
    counts.revealedPostBetSamples > 0
      ? clamp((6 * baseBluff + counts.revealedWeakPostBets) / (6 + counts.revealedPostBetSamples), 0.02, 0.42)
      : baseBluff;

  const hatCallPost = (M_PRIOR * P0_POST_CALL + counts.postCallWhenFacingBet) / (M_PRIOR + counts.postFaceBetOpp);
  const hatRaisePost = (M_PRIOR * P0_POST_RAISE + counts.postRaiseWhenFacingBet) / (M_PRIOR + counts.postFaceBetOpp);
  const callMargin = clamp(0.15 - 0.55 * (hatCallPost - P0_POST_CALL), -0.08, 0.25);
  const raiseThreshold = clamp(0.88 - 0.5 * (hatRaisePost - P0_POST_RAISE), 0.75, 0.95);
  const betSize = clamp((M_SIZE * R0_BET_SIZE + counts.betRatioSum) / (M_SIZE + counts.betRatioCount), 0.33, 1.25);

  const profile: StyleProfile = {
    enter: { early: enterFor('early'), middle: enterFor('middle'), late: enterFor('late') },
    raiseEntry,
    callRaise,
    reraise,
    callReraise,
    valueThreshold,
    raiseThreshold,
    callMargin,
    bluff,
    betSize,
  };

  const stats: OpponentStats = {
    handsPlayedPct: roundPct(counts.handsWithVpip, counts.handsObserved),
    raisedPreFlopPct: roundPct(counts.handsWithPfr, counts.handsObserved),
    reRaisePct: roundPct(counts.reraiseCount, counts.faceRaiseOpp),
    postFlopBetPct: roundPct(counts.postBetWhenCheckedTo, counts.postCheckedToOpp),
    callDownPct: roundPct(counts.postCallWhenFacingBet, counts.postFaceBetOpp),
    avgBetPotPct: counts.betRatioCount > 0 ? Math.round((counts.betRatioSum / counts.betRatioCount) * 100) : null,
    chances: {
      handsPlayed: counts.handsObserved,
      raisedPreFlop: counts.handsObserved,
      reRaise: counts.faceRaiseOpp,
      postFlopBet: counts.postCheckedToOpp,
      callDown: counts.postFaceBetOpp,
      avgBetPot: counts.betRatioCount,
    },
  };

  const styleLabel = classifyStyleLabel(profile, stats, counts.handsObserved);

  return {
    id: options.id ?? slugId(counts.name, source),
    name: counts.name,
    source,
    handsObserved: counts.handsObserved,
    styleLabel,
    profile,
    stats,
    readSummary: buildReadSummary(styleLabel, stats, counts.handsObserved),
    createdAt: options.createdAt ?? Date.now(),
  };
}

/** Extracts and clones all observed players from parsed hand records. */
export function cloneOpponentsFromRecords(
  records: readonly HandRecord[],
  options: {
    source?: 'pokerstars' | 'sample_pack';
    excludeHero?: boolean;
    minHands?: number;
    createdAt?: number;
  } = {},
): ClonedOpponentProfile[] {
  const minHands = options.minHands ?? 1;
  const source = options.source ?? 'pokerstars';
  const createdAt = options.createdAt ?? Date.now();
  return extractPlayerBehaviors(records, { excludeHero: options.excludeHero ?? true })
    .filter((entry) => entry.handsObserved >= minHands)
    .map((entry) => synthesizeOpponentProfile(entry, { source, createdAt }))
    .sort((a, b) => b.handsObserved - a.handsObserved || a.name.localeCompare(b.name));
}

/**
 * Style Twins from the imported hands in Stats. Players from the synthetic demo hands become twins
 * marked as synthetic demo data, the same as the twins from the demo packs; every other imported
 * player is a twin of a real hand history.
 */
export function cloneOpponentsFromImported(records: readonly HandRecord[], createdAt?: number): ClonedOpponentProfile[] {
  const demo = records.filter((record) => isSyntheticDemo(record.id));
  const real = records.filter((record) => !isSyntheticDemo(record.id));
  return [
    ...cloneOpponentsFromRecords(real, { source: 'pokerstars', createdAt }),
    ...cloneOpponentsFromRecords(demo, { source: 'sample_pack', createdAt }),
  ];
}

/** Parses raw PokerStars text and synthesizes cloned opponent profiles in one call. */
export function cloneOpponentsFromPokerStars(
  text: string,
  options: {
    source?: 'pokerstars' | 'sample_pack';
    excludeHero?: boolean;
    minHands?: number;
    createdAt?: number;
  } = {},
): { profiles: ClonedOpponentProfile[]; records: HandRecord[]; skippedCount: number; skipped: Partial<Record<SkipReason, number>> } {
  const parsed = parsePokerStars(text);
  const profiles = cloneOpponentsFromRecords(parsed.records, options);
  const skipped: Partial<Record<SkipReason, number>> = {};
  for (const hand of parsed.skipped) skipped[hand.reason] = (skipped[hand.reason] ?? 0) + 1;
  return { profiles, records: parsed.records, skippedCount: parsed.skipped.length, skipped };
}
