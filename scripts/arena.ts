import { runArena, type ArenaSeat, type ArenaStanding } from '../src/game/arena';
import { BOTS } from '../src/game/bots';

/**
 * Measures the bots against each other.
 *
 *   pnpm arena            20000 hands, seed 1
 *   pnpm arena 50000 7    50000 hands, seed 7
 *
 * The "schema" bot plays the two schemas of the lab exactly, so its line shows
 * whether those schemas win against the sparring opponents.
 */

const DEFAULT_HANDS = 20000;
const DEFAULT_SEED = 1;

const TABLES: { title: string; seats: ArenaSeat[] }[] = [
  {
    title: 'Sparring table (the one you play at)',
    seats: [
      { name: 'schema', bot: BOTS.schema },
      { name: 'station 1', bot: BOTS.station },
      { name: 'station 2', bot: BOTS.station },
      { name: 'rock', bot: BOTS.rock },
      { name: 'maniac', bot: BOTS.maniac },
      { name: 'solid', bot: BOTS.solid },
    ],
  },
  {
    title: 'Five calling stations',
    seats: [
      { name: 'schema', bot: BOTS.schema },
      ...[1, 2, 3, 4, 5].map((index) => ({ name: `station ${String(index)}`, bot: BOTS.station })),
    ],
  },
  {
    title: 'Five solid players',
    seats: [
      { name: 'schema', bot: BOTS.schema },
      ...[1, 2, 3, 4, 5].map((index) => ({ name: `solid ${String(index)}`, bot: BOTS.solid })),
    ],
  },
];

function parsePositiveInteger(text: string | undefined, fallback: number, label: string): number {
  if (text === undefined) return fallback;
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${label} must be a positive whole number, got "${text}"`);
  return value;
}

function formatRow(standing: ArenaStanding): string {
  const result = `${standing.bbPer100 >= 0 ? '+' : ''}${standing.bbPer100.toFixed(1)}`;
  const margin = `±${standing.margin95.toFixed(1)}`;
  const percent = (share: number): string => `${(share * 100).toFixed(0)}%`;
  return [
    standing.name.padEnd(12),
    result.padStart(8),
    margin.padStart(8),
    percent(standing.vpip).padStart(6),
    percent(standing.pfr).padStart(6),
  ].join(' ');
}

function main(): void {
  const hands = parsePositiveInteger(process.argv[2], DEFAULT_HANDS, 'hands');
  const seed = parsePositiveInteger(process.argv[3], DEFAULT_SEED, 'seed');
  const lines: string[] = [`${String(hands)} hands per table, seed ${String(seed)}, results in big blinds per 100 hands`];
  for (const { title, seats } of TABLES) {
    lines.push('', title, `${'seat'.padEnd(12)} ${'bb/100'.padStart(8)} ${'95%'.padStart(8)} ${'VPIP'.padStart(6)} ${'PFR'.padStart(6)}`);
    for (const standing of runArena(seats, { hands, seed })) lines.push(formatRow(standing));
  }
  process.stdout.write(`${lines.join('\n')}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
