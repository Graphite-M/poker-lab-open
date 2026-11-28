import { DRILL_IDS, type DrillId } from './drills';

export interface BucketScore {
  answered: number;
  correct: number;
}

export interface DrillProgress {
  answered: number;
  correct: number;
  /** Correct answers in a row right now. */
  streak: number;
  bestStreak: number;
  /** Scores per topic, keyed by the `bucket` of the questions. */
  buckets: Record<string, BucketScore>;
}

export type Progress = Record<DrillId, DrillProgress>;

const MIN_ANSWERS_TO_JUDGE = 3;
const MASTERED_SHARE = 0.85;

const emptyDrill = (): DrillProgress => ({ answered: 0, correct: 0, streak: 0, bestStreak: 0, buckets: {} });

export function emptyProgress(): Progress {
  return { preflop: emptyDrill(), postflop: emptyDrill(), price: emptyDrill(), ranking: emptyDrill(), solver: emptyDrill() };
}

/** Returns a new progress value with one more answer counted. */
export function recordAnswer(progress: Progress, drill: DrillId, bucket: string, correct: boolean): Progress {
  const before = progress[drill];
  const bucketBefore = before.buckets[bucket] ?? { answered: 0, correct: 0 };
  const streak = correct ? before.streak + 1 : 0;
  return {
    ...progress,
    [drill]: {
      answered: before.answered + 1,
      correct: before.correct + (correct ? 1 : 0),
      streak,
      bestStreak: Math.max(before.bestStreak, streak),
      buckets: {
        ...before.buckets,
        [bucket]: { answered: bucketBefore.answered + 1, correct: bucketBefore.correct + (correct ? 1 : 0) },
      },
    },
  };
}

/** A new progress value with one drill back to a fresh start. */
export function resetDrill(progress: Progress, drill: DrillId): Progress {
  return { ...progress, [drill]: emptyDrill() };
}

/** Answers given in all drills together. */
export function totalAnswered(progress: Progress): number {
  return DRILL_IDS.reduce((sum, drill) => sum + progress[drill].answered, 0);
}

/** The topic that most needs practice, or null when none has enough answers or all are mastered. */
export function weakestBucket(progress: DrillProgress): string | null {
  let weakest: string | null = null;
  let lowestShare = MASTERED_SHARE;
  for (const [bucket, score] of Object.entries(progress.buckets)) {
    if (score.answered < MIN_ANSWERS_TO_JUDGE) continue;
    const share = score.correct / score.answered;
    if (share < lowestShare) {
      lowestShare = share;
      weakest = bucket;
    }
  }
  return weakest;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;

function parseBucket(value: unknown): BucketScore | null {
  if (!isRecord(value) || !isCount(value.answered) || !isCount(value.correct)) return null;
  return value.correct <= value.answered ? { answered: value.answered, correct: value.correct } : null;
}

function parseDrill(value: unknown): DrillProgress {
  if (!isRecord(value)) return emptyDrill();
  const { answered, correct, streak, bestStreak, buckets } = value;
  if (!isCount(answered) || !isCount(correct) || !isCount(streak) || !isCount(bestStreak)) return emptyDrill();
  if (correct > answered || streak > bestStreak || bestStreak > answered) return emptyDrill();

  const parsedBuckets: Record<string, BucketScore> = {};
  if (isRecord(buckets)) {
    for (const [bucket, score] of Object.entries(buckets)) {
      const parsed = parseBucket(score);
      if (parsed !== null) parsedBuckets[bucket] = parsed;
    }
  }
  return { answered, correct, streak, bestStreak, buckets: parsedBuckets };
}

/** Rebuilds progress from stored data, replacing anything unreadable with a fresh start. */
export function parseProgress(value: unknown): Progress {
  const progress = emptyProgress();
  if (!isRecord(value)) return progress;
  for (const drill of DRILL_IDS) progress[drill] = parseDrill(value[drill]);
  return progress;
}
