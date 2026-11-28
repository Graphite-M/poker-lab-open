import { readJson, writeJson } from './local';

const MARKER_KEY = 'poker-lab:last-study-plan-at';

/** When a study plan was last made in this browser, in milliseconds since the epoch; null when none was. */
export function loadStudyPlanTime(): number | null {
  const stored = readJson(MARKER_KEY);
  return typeof stored === 'number' && Number.isFinite(stored) ? stored : null;
}

/** Remembers when a study plan was made, so Progress can show what changed after it. */
export function saveStudyPlanTime(at: number): boolean {
  return writeJson(MARKER_KEY, at);
}
