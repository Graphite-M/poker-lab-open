import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readHandFile, summarizeImport, type FileImport, type SkipCause } from '../src/analysis/importHands';
import { parsePokerStars } from '../src/analysis/pokerstars';

/**
 * Runs hand history files through the importer without storing anything, to see what the lab
 * would take in and what it would leave out.
 *
 *   pnpm import-check                     reads work/hand-histories (kept out of git)
 *   pnpm import-check ~/Downloads/hands   reads other folders or single files
 *
 * It prints counts, stakes, months and the first line of a few hands it left out. It never
 * prints the names of the players.
 */

const DEFAULT_FOLDER = 'work/hand-histories';
const READABLE = /\.(?:txt|json)$/i;
const EXAMPLES_PER_CAUSE = 3;

function filesUnder(path: string): string[] {
  const found = statSync(path, { throwIfNoEntry: false });
  if (found === undefined) {
    throw new Error(`${path} does not exist. Put the hand history files there, or name another folder after the command.`);
  }
  if (!found.isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)))
    .filter((file) => READABLE.test(file));
}

function tally<Key extends string | number>(keys: readonly Key[]): [Key, number][] {
  const counts = new Map<Key, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return [...counts.entries()].sort(([first], [second]) => (first < second ? -1 : 1));
}

function main(): void {
  const targets = process.argv.slice(2);
  const files = (targets.length > 0 ? targets : [DEFAULT_FOLDER]).flatMap(filesUnder);
  if (files.length === 0) throw new Error(`no .txt or .json files found in ${targets.join(', ') || DEFAULT_FOLDER}`);

  const read: FileImport[] = [];
  const examples = new Map<SkipCause, string[]>();
  const unreadable: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const result = readHandFile(text);
    read.push(result);
    if (result.kind === 'unknown' || result.kind === 'otherLanguage') unreadable.push(`${file} (${result.kind})`);
    if (result.kind !== 'pokerstars') continue;
    for (const { reason, excerpt } of parsePokerStars(text).skipped) {
      const list = examples.get(reason) ?? [];
      if (list.length < EXAMPLES_PER_CAUSE) list.push(excerpt);
      examples.set(reason, list);
    }
  }

  const summary = summarizeImport(read);
  const records = read.flatMap((result) => result.records);
  const lines = [`${String(files.length)} files, ${String(summary.imported)} hands read, ${String(summary.skippedTotal)} left out`];

  if (summary.skippedTotal > 0) {
    lines.push('', 'Left out, by cause');
    for (const [cause, count] of Object.entries(summary.skipped)) {
      lines.push(`  ${cause.padEnd(18)} ${String(count).padStart(6)}`);
      for (const example of examples.get(cause as SkipCause) ?? []) lines.push(`      ${example}`);
    }
  }
  if (unreadable.length > 0) lines.push('', 'Files with nothing the lab can read', ...unreadable.map((file) => `  ${file}`));

  if (records.length > 0) {
    const netBigBlinds = records.reduce((sum, record) => sum + record.heroNet / record.bigBlind, 0);
    const month = (playedAt: number): string => (playedAt === 0 ? 'no date' : new Date(playedAt).toISOString().slice(0, 7));
    lines.push('', `Hero result over these hands: ${netBigBlinds >= 0 ? '+' : ''}${netBigBlinds.toFixed(1)} big blinds`);
    lines.push('', 'Hands by big blind (cents for cash games, chips for tournaments)');
    for (const [bigBlind, count] of tally(records.map((record) => record.bigBlind))) {
      lines.push(`  ${String(bigBlind).padStart(8)} ${String(count).padStart(6)}`);
    }
    lines.push('', 'Hands by month');
    for (const [label, count] of tally(records.map((record) => month(record.playedAt)))) {
      lines.push(`  ${label.padEnd(8)} ${String(count).padStart(6)}`);
    }
    lines.push('', `Hands that went to showdown: ${String(records.filter((record) => record.wentToShowdown).length)}`);
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
