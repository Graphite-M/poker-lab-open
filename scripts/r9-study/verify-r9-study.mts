import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const fixturePath = resolve(repoRoot, 'scripts/r9-study/fixtures/river-cases-v1.jsonl');
const generatorUrl = new URL('./river-cases.mts', import.meta.url).href;
const generator = await import(generatorUrl) as {
  generateRiverCases: () => Array<{
    block: number;
    index: number;
    seed: number;
    board: string[];
    hero: [string, string];
  }>;
  renderRiverCases: (cases: readonly unknown[]) => string;
};
const generatedCases = generator.generateRiverCases();
assert.equal(generatedCases.length, 256);
assert.equal(
  generator.renderRiverCases(generatedCases),
  readFileSync(fixturePath, 'utf8'),
  'Public river fixture differs from generated output.',
);
assert.deepEqual(generatedCases.map((entry) => `${String(entry.block)}:${String(entry.index)}`),
  Array.from({ length: 32 }, (_, block) =>
    Array.from({ length: 8 }, (_, index) => `${String(block)}:${String(index)}`),
  ).flat());
for (const entry of generatedCases) {
  assert.equal(entry.seed, 53_701_001 + entry.block);
  assert.equal(entry.board.length, 5);
  assert.equal(entry.hero.length, 2);
  assert.equal(new Set([...entry.board, ...entry.hero]).size, 7);
  assert.deepEqual(
    Object.keys(entry).sort(),
    ['block', 'board', 'format', 'hero', 'id', 'index', 'seed'].sort(),
  );
}
const manifestPath = resolve(repoRoot, 'scripts/r9-study/fixtures/river-cases-v1.manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
  generatorSha256: string;
  cardsSourceSha256: string;
  evaluateSourceSha256: string;
  fixtureSha256: string;
  cases: number;
};
function fileHash(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
assert.equal(manifest.cases, generatedCases.length);
assert.equal(manifest.generatorSha256, fileHash(resolve(repoRoot, 'scripts/r9-study/river-cases.mts')));
assert.equal(manifest.cardsSourceSha256, fileHash(resolve(repoRoot, 'src/core/cards.ts')));
assert.equal(manifest.evaluateSourceSha256, fileHash(resolve(repoRoot, 'src/core/evaluate.ts')));
assert.equal(manifest.fixtureSha256, fileHash(fixturePath));

const aggregatorUrl = new URL('./aggregate-r9-study.mts', import.meta.url).href;
const { buildResult } = await import(aggregatorUrl) as {
  buildResult: () => {
    sixSeat: {
      pairedHands: number;
      independentClusters: number;
      pairedSessionCells: number;
      decodedPairedPayoutDifferences: number;
      sourceArmHandsRepresented: number;
      sourceReportedZeroSumHandChecks: number;
      primary: { mean: number; low: number; high: number };
      guardCounters: {
        coldShovesPrevented: number;
        guardCounterCoverage: string;
        observedRiverResponses: number;
        observedCounterCoverage: string;
      };
    };
    river: { boards: number; decisions: number; independentClusters: number; meanCostPerPot: { baseline: number; guarded: number }; reduction: { mean: number; low: number; high: number } };
  };
};
const result = buildResult();
const publishedPath = resolve(repoRoot, 'docs/verification/r9-river.json');
const published = JSON.parse(readFileSync(publishedPath, 'utf8')) as {
  completeSixSeatHands: { pairedDeals: number; difference: number; paired95PercentInterval: [number, number]; preventedOverrides: number };
  riverCheckOrAllIn: { independentBoards: number; decisions: number; withoutGuard: number; withGuard: number; reduction: number; reduction95PercentInterval: [number, number] };
};
function closeEnough(actual: number, expected: number): void {
  assert.ok(Math.abs(actual - expected) <= 1e-12, `Aggregate differs: ${String(actual)} != ${String(expected)}.`);
}
closeEnough(result.sixSeat.primary.mean, published.completeSixSeatHands.difference);
closeEnough(result.sixSeat.primary.low, published.completeSixSeatHands.paired95PercentInterval[0]);
closeEnough(result.sixSeat.primary.high, published.completeSixSeatHands.paired95PercentInterval[1]);
assert.equal(result.sixSeat.guardCounters.coldShovesPrevented, published.completeSixSeatHands.preventedOverrides);
assert.equal(result.sixSeat.guardCounters.guardCounterCoverage, '96/96 guarded sessions');
assert.equal(result.sixSeat.guardCounters.observedCounterCoverage, '96/96 guarded sessions');
assert.equal(result.sixSeat.guardCounters.observedRiverResponses, 1240);
closeEnough(result.river.meanCostPerPot.baseline, published.riverCheckOrAllIn.withoutGuard);
closeEnough(result.river.meanCostPerPot.guarded, published.riverCheckOrAllIn.withGuard);
closeEnough(result.river.reduction.mean, published.riverCheckOrAllIn.reduction);
closeEnough(result.river.reduction.low, published.riverCheckOrAllIn.reduction95PercentInterval[0]);
closeEnough(result.river.reduction.high, published.riverCheckOrAllIn.reduction95PercentInterval[1]);

const counts = {
  sixSeatPairs: result.sixSeat.pairedSessionCells,
  sixSeatHands: result.sixSeat.pairedHands,
  sixSeatIndependentBlocks: result.sixSeat.independentClusters,
  riverBoards: result.river.boards,
  riverDecisions: result.river.decisions,
  riverIndependentBlocks: result.river.independentClusters,
};
assert.equal(counts.sixSeatHands, published.completeSixSeatHands.pairedDeals);
assert.equal(result.sixSeat.decodedPairedPayoutDifferences, 211_200);
assert.equal(result.sixSeat.sourceArmHandsRepresented, 422_400);
assert.equal(result.sixSeat.sourceReportedZeroSumHandChecks, 422_400);
assert.equal(counts.riverBoards, published.riverCheckOrAllIn.independentBoards);
assert.equal(counts.riverDecisions, published.riverCheckOrAllIn.decisions);
process.stdout.write(JSON.stringify({
  deterministicFixture: true,
  publishedAggregateParity: true,
  ...counts,
  decodedPairedPayoutDifferences: result.sixSeat.decodedPairedPayoutDifferences,
  sourceArmHandsRepresented: result.sixSeat.sourceArmHandsRepresented,
  sourceReportedZeroSumHandChecks: result.sixSeat.sourceReportedZeroSumHandChecks,
  coldShovesPrevented: result.sixSeat.guardCounters.coldShovesPrevented,
  guardCounterCoverage: result.sixSeat.guardCounters.guardCounterCoverage,
  observedRiverResponses: result.sixSeat.guardCounters.observedRiverResponses,
  observedCounterCoverage: result.sixSeat.guardCounters.observedCounterCoverage,
}, null, 2) + '\n');
