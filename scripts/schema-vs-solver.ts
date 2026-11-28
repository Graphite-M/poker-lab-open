import { readFileSync } from 'node:fs';
import { summarizeSchema, type CheckedQuestion, type SchemaSummary } from '../src/analysis/schemaVsSolver';
import { parseSolverLibrary, topicOf, type SolverQuestion } from '../src/trainer/solver';

/**
 * Compares the post-flop plan against the final betting exercise model.
 *
 *   pnpm schema-vs-solver
 *
 * The questions are not a sample of real play: the generator picks the right answer first, evenly
 * among the moves on offer, and keeps only clear-cut decisions. So the shares below say how the
 * schema does on this set of questions, not how often it is right at a table.
 */

const LIBRARY_PATH = 'public/showdown-drills.json';
const TOP_MISSES = 12;

const facingOf = (question: SolverQuestion): string => topicOf(question).split(':')[1] ?? '';

type GroupOf = (checked: CheckedQuestion) => string;

function formatRow(summary: SchemaSummary): string {
  const share = (count: number): string => `${((count / summary.questions) * 100).toFixed(0)}%`;
  const cost =
    summary.priced === 0
      ? ''
      : `${(summary.meanCostOfPot * 100).toFixed(1)}% of pot, ${summary.meanCostBigBlinds.toFixed(1)} BB`;
  return [
    summary.key.padEnd(38),
    String(summary.questions).padStart(6),
    share(summary.agreed).padStart(7),
    String(summary.priced).padStart(8),
    String(summary.unpriced).padStart(9),
    `  ${cost}`,
  ].join('');
}

function printTable(title: string, summaries: readonly SchemaSummary[]): void {
  process.stdout.write(`\n${title}\n`);
  process.stdout.write(`${''.padEnd(38)}${'asked'.padStart(6)}${'agree'.padStart(7)}${'misses'.padStart(8)}${'no price'.padStart(9)}  mean cost of a priced miss\n`);
  for (const summary of summaries) process.stdout.write(`${formatRow(summary)}\n`);
}

function main(): void {
  const library = parseSolverLibrary(JSON.parse(readFileSync(LIBRARY_PATH, 'utf8')) as unknown);
  const table = (title: string, groupOf: GroupOf, sortByKey = true): void => {
    const summaries = summarizeSchema(library, groupOf);
    printTable(title, sortByKey ? summaries.sort((first, second) => first.key.localeCompare(second.key)) : summaries);
  };

  process.stdout.write(`Post-flop schema against the showdown model on ${String(library.questions.length)} questions\n`);
  process.stdout.write('The questions are balanced by answer and clear-cut only, so this is not how often the schema is right at a table.\n');

  table('All questions', () => 'all');
  table('By row of the schema', ({ result }) => result.spot.made);
  table('By situation', ({ question }) => `${question.street}, ${facingOf(question)}`);
  table('By row and situation', ({ result, question }) => `${result.spot.made}, ${facingOf(question)}`);
  table('By scenario and seat', ({ question }) => `${question.scenario}, seat ${String(question.seat)}`);

  // The misses, grouped by what the schema did and what the practice model does, most frequent first.
  const misses = summarizeSchema(library, ({ result, question }) =>
    result.agrees ? 'agreed' : `${result.spot.made}, ${facingOf(question)}: ${result.advice} -> ${result.best}`,
  )
    .filter((summary) => summary.key !== 'agreed')
    .sort((first, second) => second.questions - first.questions)
    .slice(0, TOP_MISSES);
  printTable(`Most common misses (row, situation: schema -> practice model), top ${String(TOP_MISSES)}`, misses);
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
