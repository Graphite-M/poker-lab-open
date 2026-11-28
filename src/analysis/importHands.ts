import type { HandRecord } from '../game/record';
import { parseBackup } from '../storage/backup';
import type { Progress } from '../trainer/progress';
import { parsePokerStars, type SkipReason } from './pokerstars';

/** Why something in a file was left out: a hand of a history, or a row of a backup. */
export type SkipCause = SkipReason | 'notARecord';

export type SkipCounts = Partial<Record<SkipCause, number>>;

export interface FileImport {
  /**
   * What the file turned out to be: a hand history, a backup saved by the lab, a PokerStars
   * history written in a language other than English, or nothing the lab can read.
   */
  kind: 'pokerstars' | 'backup' | 'otherLanguage' | 'unknown';
  records: HandRecord[];
  skipped: SkipCounts;
  /** The trainer's scores, when the file is a backup that holds them. */
  progress: Progress | null;
}

const NOTHING: Omit<FileImport, 'kind'> = { records: [], skipped: {}, progress: null };

function readBackup(text: string): FileImport {
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    return { kind: 'unknown', ...NOTHING };
  }
  const backup = parseBackup(content);
  if (backup === null) return { kind: 'unknown', ...NOTHING };
  return {
    kind: 'backup',
    records: backup.hands,
    skipped: backup.skippedRows === 0 ? {} : { notARecord: backup.skippedRows },
    progress: backup.progress,
  };
}

/** Reads the text of one file: a PokerStars hand history or a backup saved by this lab. Never throws. */
export function readHandFile(text: string): FileImport {
  const content = text.replace(/^\uFEFF/, '').trimStart();
  if (content.startsWith('[') || content.startsWith('{')) return readBackup(content);

  const { records, skipped } = parsePokerStars(content);
  if (records.length === 0 && skipped.length === 0) {
    // The parser knows the English wording only; the room's name without it points at another language.
    return { kind: content.includes('PokerStars') ? 'otherLanguage' : 'unknown', ...NOTHING };
  }
  const counts: SkipCounts = {};
  for (const { reason } of skipped) counts[reason] = (counts[reason] ?? 0) + 1;
  return { kind: 'pokerstars', records, skipped: counts, progress: null };
}

export interface ImportSummary {
  imported: number;
  skipped: SkipCounts;
  skippedTotal: number;
  /** Files in which nothing readable was found. */
  unknownFiles: number;
  otherLanguageFiles: number;
}

export function summarizeImport(files: readonly FileImport[]): ImportSummary {
  const summary: ImportSummary = { imported: 0, skipped: {}, skippedTotal: 0, unknownFiles: 0, otherLanguageFiles: 0 };
  for (const file of files) {
    summary.imported += file.records.length;
    if (file.kind === 'unknown') summary.unknownFiles += 1;
    if (file.kind === 'otherLanguage') summary.otherLanguageFiles += 1;
    for (const [cause, count] of Object.entries(file.skipped) as [SkipCause, number][]) {
      summary.skipped[cause] = (summary.skipped[cause] ?? 0) + count;
      summary.skippedTotal += count;
    }
  }
  return summary;
}
