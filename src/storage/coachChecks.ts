import type { PlanAction } from '../coach/facts';
import { isSyntheticDemo } from '../analysis/demoHistory';
import { readJson, writeJson } from './local';

const LOG_KEY = 'poker-lab:coach-checks:v1';
export const COACH_CHECK_WINDOW = 1000;
export const SOLVER_CHECK_WINDOW = 1000;

export type CoachCheckKind = 'answered' | 'skipped';
export type CoachCheckGroup = 'table' | 'imported' | 'synthetic' | 'solver';
export type CoachCheckAction = PlanAction | 'allin';

export interface CoachCheckEntry {
  /** Hand id for review checks, or the public solver question id for a transfer check. */
  handId: string;
  at: number;
  group: CoachCheckGroup;
  kind: CoachCheckKind;
  action: CoachCheckAction | null;
  correct: boolean | null;
}

export interface CoachCheckScore {
  answered: number;
  correct: number;
  skipped: number;
}

export type CoachCheckScores = Record<CoachCheckGroup, CoachCheckScore>;

const ACTIONS: readonly CoachCheckAction[] = ['fold', 'check', 'call', 'bet', 'raise', 'allin'];
const GROUPS: readonly CoachCheckGroup[] = ['table', 'imported', 'synthetic', 'solver'];
const listeners = new Set<() => void>();
let snapshot: CoachCheckEntry[] | null = null;
let storageListenerAttached = false;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function parseEntry(value: unknown): CoachCheckEntry | null {
  if (!isRecord(value)) return null;
  const { handId, at, group, kind, action, correct } = value;
  if (typeof handId !== 'string' || handId === '' || typeof at !== 'number' || !Number.isFinite(at)) return null;
  const parsedGroup = GROUPS.find((candidate) => candidate === group);
  if (parsedGroup === undefined || (kind !== 'answered' && kind !== 'skipped')) return null;
  if (kind === 'skipped') {
    return action === null && correct === null ? { handId, at, group: parsedGroup, kind, action: null, correct: null } : null;
  }
  const parsedAction = ACTIONS.find((candidate) => candidate === action);
  if (parsedAction === undefined || typeof correct !== 'boolean' || (parsedGroup !== 'solver' && parsedAction === 'allin')) return null;
  return { handId, at, group: parsedGroup, kind, action: parsedAction, correct };
}

function parseEntries(value: unknown): CoachCheckEntry[] | null {
  if (!Array.isArray(value)) return null;
  const entries = value.flatMap((row) => {
    const entry = parseEntry(row);
    return entry === null ? [] : [entry];
  });
  return limitEntries(entries);
}

/** Solver transfer checks have their own window, so they cannot displace hand first attempts. */
function limitEntries(entries: readonly CoachCheckEntry[]): CoachCheckEntry[] {
  const handEntries = entries.filter((entry) => entry.group !== 'solver').slice(-COACH_CHECK_WINDOW);
  const solverEntries = entries.filter((entry) => entry.group === 'solver').slice(-SOLVER_CHECK_WINDOW);
  const kept = new Set([...handEntries, ...solverEntries]);
  return entries.filter((entry) => kept.has(entry));
}

function readStoredCoachChecks(): CoachCheckEntry[] | null {
  return parseEntries(readJson(LOG_KEY));
}

export function loadCoachChecks(): CoachCheckEntry[] {
  return readStoredCoachChecks() ?? snapshot ?? [];
}

export function getCoachChecksSnapshot(): CoachCheckEntry[] {
  snapshot ??= loadCoachChecks();
  return snapshot;
}

export function subscribeCoachChecks(listener: () => void): () => void {
  listeners.add(listener);
  if (!storageListenerAttached && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('storage', onCoachChecksStorage);
    storageListenerAttached = true;
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && storageListenerAttached && typeof window !== 'undefined') {
      window.removeEventListener('storage', onCoachChecksStorage);
      storageListenerAttached = false;
    }
  };
}

function publish(entries: CoachCheckEntry[]): void {
  snapshot = entries;
  for (const listener of listeners) listener();
}

function onCoachChecksStorage(event: StorageEvent): void {
  if (event.key !== LOG_KEY && event.key !== null) return;
  snapshot = readStoredCoachChecks() ?? [];
  for (const listener of listeners) listener();
}

export function coachCheckGroup(handId: string, kind: 'table' | 'imported'): CoachCheckGroup {
  return kind === 'table' ? 'table' : isSyntheticDemo(handId) ? 'synthetic' : 'imported';
}

export function recordCoachCheck(entry: CoachCheckEntry): { entries: CoachCheckEntry[]; saved: boolean; alreadyRecorded: boolean } {
  // Read the shared store at write time. A memoized snapshot can be stale when another tab has
  // written a different hand since this tab last rendered.
  const current = readStoredCoachChecks() ?? getCoachChecksSnapshot();
  if (current.some((row) => row.handId === entry.handId)) {
    publish(current);
    return { entries: current, saved: true, alreadyRecorded: true };
  }
  const entries = limitEntries([...current, entry]);
  const saved = writeJson(LOG_KEY, entries);
  if (saved) publish(entries);
  return { entries, saved, alreadyRecorded: false };
}

export function summarizeCoachChecks(entries: readonly CoachCheckEntry[]): CoachCheckScores {
  const scores: CoachCheckScores = {
    table: { answered: 0, correct: 0, skipped: 0 },
    imported: { answered: 0, correct: 0, skipped: 0 },
    synthetic: { answered: 0, correct: 0, skipped: 0 },
    solver: { answered: 0, correct: 0, skipped: 0 },
  };
  for (const entry of entries) {
    const score = scores[entry.group];
    if (entry.kind === 'skipped') score.skipped += 1;
    else {
      score.answered += 1;
      if (entry.correct === true) score.correct += 1;
    }
  }
  return scores;
}

export function clearCoachChecks(): boolean {
  const saved = writeJson(LOG_KEY, []);
  if (saved) publish([]);
  return saved;
}
