import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import { parseSolverLibrary } from '../trainer/solver';
import { SCHEMA_CASES_PATH, SCHEMA_CASES_RANDOM, SCHEMA_CASES_SEED, buildSchemaCases, schemaCasesFile } from './schemaCases';

describe("the reference decisions for the practice strategy", () => {
  const library = parseSolverLibrary(JSON.parse(readFileSync('public/showdown-drills.json', 'utf8')) as unknown);
  const cases = buildSchemaCases(library, createRng(SCHEMA_CASES_SEED), SCHEMA_CASES_RANDOM);

  it('are the answers the schema gives today (run `pnpm schema-cases` after changing the schema)', () => {
    expect(readFileSync(SCHEMA_CASES_PATH, 'utf8')).toBe(schemaCasesFile(cases));
  });

  it('cover every row of the schema and every piece of advice', () => {
    expect(new Set(cases.map((row) => row[7]))).toEqual(new Set(['strong', 'topPair', 'weakPair', 'draw', 'nothing']));
    expect(new Set(cases.map((row) => row[9]))).toEqual(new Set(['bet', 'raise', 'call', 'check', 'fold']));
  });
});
