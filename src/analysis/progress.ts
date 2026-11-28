import type { HandRecord } from '../game/record';
import type { DrillId } from '../trainer/drills';
import { analyze, type Analysis, type LeakId } from './analyze';
import { isSyntheticDemo } from './demoHistory';

/**
 * Whether the player is getting better, from the player's own stored data: how often each top mistake
 * happened per ten hands in the earlier and the latest hands, the Practice score per topic over time, and
 * what changed since the last study plan. The synthetic demo hands are left out: they are not the
 * learner's play. With too few hands or answers nothing is compared, and the result says how many more
 * are needed.
 */

/** One answer in Practice, kept with its time so a score can be compared over time. */
export interface PracticeEntry {
  at: number;
  drill: DrillId;
  /** The topic of the question. */
  bucket: string;
  correct: boolean;
}

/** Hands needed in each of the two periods that are compared. */
export const MIN_HANDS_PER_PERIOD = 10;
/** Answers needed on a topic in each of the two periods that are compared. */
export const MIN_ANSWERS_PER_PERIOD = 3;
/** How many of the most frequent mistakes are followed. */
export const TOP_LEAKS = 3;
/** How many topics of Practice are shown. */
export const TOPICS_SHOWN = 4;
const HANDS_PER_RATE = 10;

/** How often one mistake happened per ten hands. */
export interface LeakTrend {
  id: LeakId;
  before: number;
  after: number;
}

export interface TopicScore {
  answered: number;
  correct: number;
}

export interface TopicTrend {
  drill: DrillId;
  bucket: string;
  earlier: TopicScore;
  latest: TopicScore;
}

export type HandsComparison =
  | { status: 'needMore'; have: number; more: number }
  | { status: 'ready'; earlierHands: number; latestHands: number; leaks: LeakTrend[] };

export type PracticeComparison =
  | { status: 'needMore'; more: number }
  | { status: 'ready'; topics: TopicTrend[] };

export type PlanComparison =
  | { status: 'noBaseline'; beforeHands: number; needed: number }
  | { status: 'needMore'; sinceHands: number; more: number }
  | { status: 'ready'; sinceHands: number; leaks: LeakTrend[] };

export interface SincePlan {
  /** When the last study plan was made, in milliseconds since the epoch. */
  at: number;
  hands: PlanComparison;
  /** Practice answers given after the plan. */
  practice: TopicScore;
}

/** The hands that count as the learner's own, oldest first. */
export function ownHands(records: readonly HandRecord[]): HandRecord[] {
  return records.filter((record) => !isSyntheticDemo(record.id)).sort((a, b) => a.playedAt - b.playedAt);
}

const rateOf = (analysis: Analysis, id: LeakId): number => {
  const count = analysis.leaks.find((leak) => leak.id === id)?.count ?? 0;
  return analysis.hands === 0 ? 0 : (count / analysis.hands) * HANDS_PER_RATE;
};

/** The most frequent mistakes of `whole`, each with its rate in the two groups of hands. */
function leakTrends(whole: Analysis, before: Analysis, after: Analysis): LeakTrend[] {
  return whole.leaks.slice(0, TOP_LEAKS).map((leak) => ({ id: leak.id, before: rateOf(before, leak.id), after: rateOf(after, leak.id) }));
}

/** The earlier half of the learner's own hands against the latest half. */
export function compareHands(records: readonly HandRecord[]): HandsComparison {
  const own = ownHands(records);
  const needed = 2 * MIN_HANDS_PER_PERIOD;
  if (own.length < needed) return { status: 'needMore', have: own.length, more: needed - own.length };
  const half = Math.floor(own.length / 2);
  const earlier = analyze(own.slice(0, half));
  const latest = analyze(own.slice(half));
  return {
    status: 'ready',
    earlierHands: earlier.hands,
    latestHands: latest.hands,
    leaks: leakTrends(analyze(own), earlier, latest),
  };
}

const scoreOf = (entries: readonly PracticeEntry[]): TopicScore => ({
  answered: entries.length,
  correct: entries.filter((entry) => entry.correct).length,
});

/** The Practice score per topic: the earlier half of its logged answers against the latest half. */
export function comparePractice(log: readonly PracticeEntry[]): PracticeComparison {
  const topics = new Map<string, PracticeEntry[]>();
  for (const entry of [...log].sort((a, b) => a.at - b.at)) {
    const key = `${entry.drill}|${entry.bucket}`;
    topics.set(key, [...(topics.get(key) ?? []), entry]);
  }
  const needed = 2 * MIN_ANSWERS_PER_PERIOD;
  const ready = [...topics.values()]
    .filter((entries) => entries.length >= needed)
    .sort((a, b) => b.length - a.length)
    .slice(0, TOPICS_SHOWN)
    .flatMap((entries) => {
      const first = entries[0];
      if (first === undefined) return [];
      const half = Math.floor(entries.length / 2);
      return [{ drill: first.drill, bucket: first.bucket, earlier: scoreOf(entries.slice(0, half)), latest: scoreOf(entries.slice(half)) }];
    });
  if (ready.length > 0) return { status: 'ready', topics: ready };
  const most = Math.max(0, ...[...topics.values()].map((entries) => entries.length));
  return { status: 'needMore', more: needed - most };
}

/** What changed since the last study plan, or null when no plan was made on this browser or in the cloud. */
export function sinceLastPlan(records: readonly HandRecord[], log: readonly PracticeEntry[], planAt: number | null): SincePlan | null {
  if (planAt === null) return null;
  const own = ownHands(records);
  const before = own.filter((record) => record.playedAt <= planAt);
  const since = own.filter((record) => record.playedAt > planAt);
  const practice = scoreOf(log.filter((entry) => entry.at > planAt));
  let hands: PlanComparison;
  if (before.length < MIN_HANDS_PER_PERIOD) {
    hands = { status: 'noBaseline', beforeHands: before.length, needed: MIN_HANDS_PER_PERIOD };
  } else if (since.length < MIN_HANDS_PER_PERIOD) {
    hands = { status: 'needMore', sinceHands: since.length, more: MIN_HANDS_PER_PERIOD - since.length };
  } else {
    const baseline = analyze(before);
    hands = { status: 'ready', sinceHands: since.length, leaks: leakTrends(baseline, baseline, analyze(since)) };
  }
  return { at: planAt, hands, practice };
}
