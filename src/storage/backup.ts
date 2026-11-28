import { isHandRecord, type HandRecord } from '../game/record';
import { parseProgress, type Progress } from '../trainer/progress';

/**
 * The file "Export Backup" writes: everything the lab keeps in the browser that cannot be made
 * again, which is the saved hands and the trainer's scores.
 */
export interface BackupFile {
  app: 'poker-lab';
  version: 2;
  /** When the copy was made, as an ISO date. */
  savedAt: string;
  hands: HandRecord[];
  trainerProgress: Progress;
}

export interface RestoredBackup {
  hands: HandRecord[];
  /** Rows of the file that were not hands. */
  skippedRows: number;
  /** Null when the file holds no progress that can be read; the progress in use then stays as it is. */
  progress: Progress | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function createBackup(hands: readonly HandRecord[], progress: Progress, savedAt: Date): BackupFile {
  return { app: 'poker-lab', version: 2, savedAt: savedAt.toISOString(), hands: [...hands], trainerProgress: progress };
}

function restore(rows: readonly unknown[], progress: Progress | null): RestoredBackup {
  const hands = rows.filter(isHandRecord);
  return { hands, skippedRows: rows.length - hands.length, progress };
}

/**
 * Reads a parsed backup file. The first version of the lab saved a bare list of hands; that form
 * is still read. Returns null for anything that is not a backup of the lab.
 */
export function parseBackup(value: unknown): RestoredBackup | null {
  if (Array.isArray(value)) return restore(value, null);
  if (!isRecord(value) || value.app !== 'poker-lab' || value.version !== 2 || !Array.isArray(value.hands)) return null;
  return restore(value.hands, isRecord(value.trainerProgress) ? parseProgress(value.trainerProgress) : null);
}
