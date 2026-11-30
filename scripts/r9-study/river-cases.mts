import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createRng,
  formatCard,
  fullDeck,
  shuffle,
  type Card,
} from '../../src/core/cards';
import { evaluate } from '../../src/core/evaluate';

const FIRST_SEED = 53_701_001;
const BLOCKS = 32;
const CASES_PER_BLOCK = 8;
const OPPONENT_RANGE_SIZE = 12;

export interface PublicRiverCase {
  format: 'r9-river-case-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: [string, string];
}

export interface RiverCaseManifest {
  format: 'r9-river-case-manifest-v1';
  cases: number;
  blocks: number;
  casesPerBlock: number;
  firstSeed: number;
  lastSeed: number;
  generatorSha256: string;
  cardsSourceSha256: string;
  evaluateSourceSha256: string;
  fixtureSha256: string;
  fixtureBytes: number;
  fields: string[];
  excludes: string[];
}

function consumePrivateRangeDraws(unexposed: readonly Card[], rng: () => number): void {
  // Keep the public deal stream identical to the historical recipe. Only the
  // number of Fisher-Yates draws is needed; no rival cards are generated.
  const comboCount = (unexposed.length * (unexposed.length - 1)) / 2;
  if (comboCount < OPPONENT_RANGE_SIZE) {
    throw new Error('The deck cannot supply the declared opponent range.');
  }
  shuffle(Array.from({ length: comboCount }, (_, index) => index), rng);
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function repoRoot(): string {
  return resolve(fileURLToPath(import.meta.url), '../../..');
}

export function generateRiverCases(): PublicRiverCase[] {
  const cases: PublicRiverCase[] = [];
  for (let block = 0; block < BLOCKS; block += 1) {
    const seed = FIRST_SEED + block;
    const rng = createRng(seed);
    for (let index = 0; index < CASES_PER_BLOCK; index += 1) {
      const shuffled = shuffle(fullDeck(), rng);
      const board = shuffled.slice(0, 5);
      const hero = shuffled.slice(5, 7);
      const unexposed = shuffled.slice(7);

      // The previous public recipe sampled a twelve-combo candidate range here.
      // Consume the same public RNG draws to keep later boards on the same stream,
      // then discard every candidate so the fixture contains no rival hole cards.
      consumePrivateRangeDraws(unexposed, rng);
      const cards = [...board, ...hero];
      if (new Set(cards).size !== 7) throw new Error(`Overlapping cards in ${String(block)}:${String(index)}.`);
      if (!Number.isFinite(evaluate(cards))) throw new Error('The public hand evaluator rejected a generated case.');
      cases.push({
        format: 'r9-river-case-v1',
        id: `b${String(block).padStart(2, '0')}-k${String(index).padStart(2, '0')}`,
        block,
        index,
        seed,
        board: board.map(formatCard),
        hero: [formatCard(hero[0] as Card), formatCard(hero[1] as Card)],
      });
    }
  }
  return cases;
}

export function renderRiverCases(cases: readonly PublicRiverCase[]): string {
  return `${cases.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

export function makeRiverCaseManifest(fixtureText: string): RiverCaseManifest {
  const root = repoRoot();
  const ownPath = fileURLToPath(import.meta.url);
  return {
    format: 'r9-river-case-manifest-v1',
    cases: BLOCKS * CASES_PER_BLOCK,
    blocks: BLOCKS,
    casesPerBlock: CASES_PER_BLOCK,
    firstSeed: FIRST_SEED,
    lastSeed: FIRST_SEED + BLOCKS - 1,
    generatorSha256: sha256(readFileSync(ownPath)),
    cardsSourceSha256: sha256(readFileSync(resolve(root, 'src/core/cards.ts'))),
    evaluateSourceSha256: sha256(readFileSync(resolve(root, 'src/core/evaluate.ts'))),
    fixtureSha256: sha256(fixtureText),
    fixtureBytes: Buffer.byteLength(fixtureText, 'utf8'),
    fields: ['format', 'id', 'block', 'index', 'seed', 'board', 'hero'],
    excludes: ['opponent hole cards', 'showdown matrices', 'equity labels', 'policy traces'],
  };
}

function isDirectExecution(): boolean {
  const invoked = process.argv[1];
  return invoked !== undefined && resolve(invoked) === fileURLToPath(import.meta.url);
}

if (isDirectExecution()) {
  const outputArg = process.argv.slice(2).find((arg) => arg.startsWith('--out='));
  const stdout = process.argv.includes('--stdout');
  const cases = generateRiverCases();
  const fixtureText = renderRiverCases(cases);
  if (stdout && outputArg !== undefined) throw new Error('Choose either --stdout or --out=PATH.');
  if (stdout) {
    process.stdout.write(fixtureText);
  } else {
    const directory = resolve(fileURLToPath(import.meta.url), '..');
    const fixturePath = outputArg === undefined
      ? resolve(directory, 'fixtures/river-cases-v1.jsonl')
      : resolve(process.cwd(), outputArg.slice('--out='.length));
    const manifestPath = resolve(directory, 'fixtures/river-cases-v1.manifest.json');
    if (existsSync(fixturePath)) {
      assert.deepEqual(readFileSync(fixturePath, 'utf8'), fixtureText, 'Existing fixture differs from the deterministic generator output.');
    } else {
      writeFileSync(fixturePath, fixtureText, { flag: 'wx' });
    }
    writeFileSync(manifestPath, `${JSON.stringify(makeRiverCaseManifest(fixtureText), null, 2)}\n`);
    process.stdout.write(`${JSON.stringify(makeRiverCaseManifest(fixtureText))}\n`);
  }
}
