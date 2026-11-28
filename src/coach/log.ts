/**
 * The most recent SDK errors stay in memory for this visit. An optional
 * diagnostic listener receives the same entries as the local log.
 */

export interface CoachLogEntry {
  at: number;
  message: string;
  /** The raw error's name and message. */
  detail: string;
}

export type CoachLogSink = (entry: CoachLogEntry) => void;

const MAX_ENTRIES = 50;
const entries: CoachLogEntry[] = [];
let sink: CoachLogSink | null = null;

export function setCoachLogSink(next: CoachLogSink | null): void {
  sink = next;
}

const detailOf = (value: unknown): string => (value instanceof Error ? `${value.name}: ${value.message}` : String(value));

export function logCoachWarning(message: string, detail: unknown): void {
  const entry: CoachLogEntry = { at: Date.now(), message, detail: detailOf(detail) };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.shift();
  sink?.(entry);
}

/** The latest entries, oldest first. */
export function recentCoachLog(): readonly CoachLogEntry[] {
  return [...entries];
}
