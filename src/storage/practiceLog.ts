import { DRILL_IDS, type DrillId } from '../trainer/drills';
import type { PracticeEntry } from '../analysis/progress';
import { readJson, writeJson } from './local';

const LOG_KEY = 'poker-lab:practice-log';
/** The newest answers kept; older ones are dropped so the log stays small. */
export const MAX_LOGGED_ANSWERS = 2000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isDrill = (value: unknown): value is DrillId => DRILL_IDS.some((drill) => drill === value);

/** Reads stored rows, skipping any that are not an answer of this app. */
export function parsePracticeLog(value: unknown): PracticeEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row: unknown) => {
    if (!isRecord(row)) return [];
    const { at, drill, bucket, correct } = row;
    if (typeof at !== 'number' || !Number.isFinite(at) || !isDrill(drill) || typeof bucket !== 'string' || typeof correct !== 'boolean') return [];
    return [{ at, drill, bucket, correct }];
  });
}

/** The answers this browser logged in Practice, oldest first; empty when nothing readable is stored. */
export function loadPracticeLog(): PracticeEntry[] {
  return parsePracticeLog(readJson(LOG_KEY));
}

/** Adds one answer to the log. Returns false when the browser refused to store it. */
export function logPracticeAnswer(entry: PracticeEntry): boolean {
  return writeJson(LOG_KEY, [...loadPracticeLog(), entry].slice(-MAX_LOGGED_ANSWERS));
}
