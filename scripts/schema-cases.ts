import { readFileSync, writeFileSync } from 'node:fs';
import {
  SCHEMA_CASES_PATH,
  SCHEMA_CASES_RANDOM,
  SCHEMA_CASES_SEED,
  buildSchemaCases,
  schemaCasesFile,
} from '../src/analysis/schemaCases';
import { createRng } from '../src/core/cards';
import { parseSolverLibrary } from '../src/trainer/solver';

/**
 * Writes the schema's expected actions for the synthetic practice and random spot fixtures.
 *
 *   pnpm schema-cases
 */

try {
  const library = parseSolverLibrary(JSON.parse(readFileSync('public/showdown-drills.json', 'utf8')) as unknown);
  const cases = buildSchemaCases(library, createRng(SCHEMA_CASES_SEED), SCHEMA_CASES_RANDOM);
  writeFileSync(SCHEMA_CASES_PATH, schemaCasesFile(cases));
  process.stdout.write(`${String(cases.length)} cases written to ${SCHEMA_CASES_PATH}\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
