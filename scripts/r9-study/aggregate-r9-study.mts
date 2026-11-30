import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';

interface SixSeatPayoutPair {
  format: 'r9-six-seat-paired-payout-diff-v2';
  block: number;
  pair: number;
  hands: number;
  zeroSumHandsPerArm: number;
  baselineNetChips: number;
  guardedNetChips: number;
  pairedDeltaNetChips: number;
  nonzeroHandDeltaCount: number;
  deltaEncoding: 'gzip(i32le)-base64, 2200 signed values, guarded minus baseline';
  deltaGzipBase64: string;
  guardedColdShovesPrevented: number;
  guardedObservedRiverResponses: number;
}

interface RiverPair {
  format: 'r9-river-paired-cost-v1';
  block: number;
  index: number;
  decisions: number;
  baselineCostPerPot: number;
  guardedCostPerPot: number;
  r3ChangedFromSolid: number;
  guardedChangedFromSolid: number;
  guardedChangedFromR3: number;
}

interface PublicRiverCase {
  format: 'r9-river-case-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: [string, string];
}

const SIX_BLOCKS = 24;
const PAIRS_PER_BLOCK = 4;
const HANDS_PER_SESSION = 2_200;
const SIX_T_CRITICAL_95 = 2.0686576104;
const RIVER_BLOCKS = 32;
const RIVER_CASES_PER_BLOCK = 8;
const DECISIONS_PER_CASE = 16;
const RIVER_T_CRITICAL_95 = 2.0395134464;

function sha256(value: Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function readJsonl<T>(path: string): T[] {
  return readFileSync(path, 'utf8')
    .split(/\r?\n/u)
    .filter((line) => line.length > 0)
    .map((line, index) => {
      try {
        return JSON.parse(line) as T;
      } catch (error) {
        throw new Error(`Invalid JSON on line ${String(index + 1)} in ${path}.`, { cause: error });
      }
    });
}

function mean(values: readonly number[]): number {
  assert.ok(values.length > 0, 'Cannot average an empty sample.');
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function sampleSd(values: readonly number[]): number {
  assert.ok(values.length > 1, 'A paired interval needs at least two clusters.');
  const center = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length - 1));
}

function tInterval(values: readonly number[], critical: number) {
  const estimate = mean(values);
  const standardError = sampleSd(values) / Math.sqrt(values.length);
  const halfWidth = critical * standardError;
  return { mean: estimate, low: estimate - halfWidth, high: estimate + halfWidth };
}

function validateFiniteNonnegative(value: number, label: string): void {
  assert.ok(Number.isFinite(value) && value >= 0, `${label} must be finite and non-negative.`);
}

function decodePayoutDeltas(row: SixSeatPayoutPair): number[] {
  const encoded = Buffer.from(row.deltaGzipBase64, 'base64');
  assert.equal(encoded.toString('base64'), row.deltaGzipBase64, `Invalid base64 in block ${String(row.block)}, pair ${String(row.pair)}.`);
  const packed = gunzipSync(encoded);
  assert.equal(packed.length, row.hands * 4, `Bad delta length in block ${String(row.block)}, pair ${String(row.pair)}.`);
  const deltas = Array.from({ length: row.hands }, (_, index) => packed.readInt32LE(index * 4));
  assert.equal(deltas.reduce((sum, delta) => sum + delta, 0), row.pairedDeltaNetChips);
  assert.equal(deltas.filter((delta) => delta !== 0).length, row.nonzeroHandDeltaCount);
  assert.equal(row.baselineNetChips + row.pairedDeltaNetChips, row.guardedNetChips);
  return deltas;
}

function summarizeSixSeat(rows: readonly SixSeatPayoutPair[]) {
  assert.equal(rows.length, SIX_BLOCKS * PAIRS_PER_BLOCK, 'Expected 96 paired session summaries.');
  const keySet = new Set<string>();
  const blockMeans: Array<{ block: number; differenceBB100: number }> = [];
  const baselineScores: number[] = [];
  const guardedScores: number[] = [];
  let decodedPairedPayoutDifferences = 0;
  let sourceArmHandsRepresented = 0;
  let sourceReportedZeroSumHandChecks = 0;
  let pairedHands = 0;
  let guardedColdShovesPrevented = 0;
  let guardedObservedRiverResponses = 0;
  let guardSessionsWithPrevention = 0;

  for (const row of rows) {
    assert.equal(row.format, 'r9-six-seat-paired-payout-diff-v2');
    assert.ok(Number.isInteger(row.block) && row.block >= 0 && row.block < SIX_BLOCKS);
    assert.ok(Number.isInteger(row.pair) && row.pair >= 0 && row.pair < PAIRS_PER_BLOCK);
    assert.equal(row.hands, HANDS_PER_SESSION);
    assert.equal(row.zeroSumHandsPerArm, HANDS_PER_SESSION);
    assert.equal(row.deltaEncoding, 'gzip(i32le)-base64, 2200 signed values, guarded minus baseline');
    for (const [label, value] of Object.entries({
      baselineNetChips: row.baselineNetChips,
      guardedNetChips: row.guardedNetChips,
      pairedDeltaNetChips: row.pairedDeltaNetChips,
      nonzeroHandDeltaCount: row.nonzeroHandDeltaCount,
      guardedColdShovesPrevented: row.guardedColdShovesPrevented,
      guardedObservedRiverResponses: row.guardedObservedRiverResponses,
    })) validateFiniteNonnegative(label.includes('NetChips') ? Math.abs(value) : value, label);
    assert.ok(Number.isInteger(row.baselineNetChips));
    assert.ok(Number.isInteger(row.guardedNetChips));
    assert.ok(Number.isInteger(row.pairedDeltaNetChips));
    assert.ok(Number.isInteger(row.nonzeroHandDeltaCount) && row.nonzeroHandDeltaCount <= row.hands);
    assert.ok(Number.isInteger(row.guardedColdShovesPrevented));
    assert.ok(Number.isInteger(row.guardedObservedRiverResponses));
    const key = `${String(row.block)}:${String(row.pair)}`;
    assert.ok(!keySet.has(key), `Duplicate six-seat pair ${key}.`);
    keySet.add(key);
    pairedHands += row.hands;
    decodedPairedPayoutDifferences += row.hands;
    sourceArmHandsRepresented += row.hands * 2;
    sourceReportedZeroSumHandChecks += row.zeroSumHandsPerArm * 2;
    const baselineBB100 = (row.baselineNetChips / 10 / row.hands) * 100;
    const guardedBB100 = (row.guardedNetChips / 10 / row.hands) * 100;
    baselineScores.push(baselineBB100);
    guardedScores.push(guardedBB100);
    const deltas = decodePayoutDeltas(row);
    assert.equal(deltas.length, row.hands);
    guardedColdShovesPrevented += row.guardedColdShovesPrevented;
    guardedObservedRiverResponses += row.guardedObservedRiverResponses;
    guardSessionsWithPrevention += Number(row.guardedColdShovesPrevented > 0);
  }
  assert.equal(keySet.size, SIX_BLOCKS * PAIRS_PER_BLOCK);

  for (let block = 0; block < SIX_BLOCKS; block += 1) {
    const paired = rows.filter((row) => row.block === block);
    assert.equal(paired.length, PAIRS_PER_BLOCK, `Block ${String(block)} must contain four paired fields.`);
    blockMeans.push({
      block,
      differenceBB100: mean(paired.map((row) => (row.pairedDeltaNetChips / 10 / row.hands) * 100)),
    });
  }
  assert.equal(decodedPairedPayoutDifferences, rows.length * HANDS_PER_SESSION);
  assert.equal(sourceArmHandsRepresented, rows.length * HANDS_PER_SESSION * 2);
  assert.equal(sourceReportedZeroSumHandChecks, sourceArmHandsRepresented);

  return {
    originalDesign: '24 blocks × 4 anonymous paired fields × 2,200 hands per arm; all per-hand payout deltas are decoded',
    pairedSessionCells: rows.length,
    pairedHands,
    independentClusters: SIX_BLOCKS,
    decodedPairedPayoutDifferences,
    sourceArmHandsRepresented,
    sourceReportedZeroSumHandChecks,
    primary: tInterval(blockMeans.map((row) => row.differenceBB100), SIX_T_CRITICAL_95),
    meanByArmBB100: {
      baseline: mean(baselineScores),
      guarded: mean(guardedScores),
    },
    guardCounters: {
      coldShovesPrevented: guardedColdShovesPrevented,
      guardCounterCoverage: `${String(rows.length)}/${String(rows.length)} guarded sessions`,
      sessionsWithAtLeastOnePrevention: guardSessionsWithPrevention,
      observedRiverResponses: guardedObservedRiverResponses,
      observedCounterCoverage: `${String(rows.length)}/${String(rows.length)} guarded sessions`,
    },
    blockMeans,
    interval: 'Two-sided 95% t interval across the 24 frozen block means (df=23).',
    replayLimit: 'All paired per-hand payout differences are decoded. The zero-sum count is source metadata, not independently recomputed from all six seats. Card deals and action histories are not retained, so this is payout-level reaggregation, not a card/action replay.',
  };
}

function summarizeRiver(rows: readonly RiverPair[], cases: readonly PublicRiverCase[]) {
  assert.equal(rows.length, RIVER_BLOCKS * RIVER_CASES_PER_BLOCK, 'Expected 256 per-case paired summaries.');
  assert.equal(cases.length, rows.length, 'The public case fixture must contain 256 positions.');
  const dataKeySet = new Set<string>();
  const caseKeySet = new Set<string>();
  const caseMap = new Map(cases.map((entry) => [`${String(entry.block)}:${String(entry.index)}`, entry]));
  const blockMeans: Array<{ block: number; costReductionPerPot: number }> = [];
  const baselineCosts: number[] = [];
  const guardedCosts: number[] = [];
  let decisions = 0;
  let r3ChangedFromSolid = 0;
  let guardedChangedFromSolid = 0;
  let guardedChangedFromR3 = 0;

  for (const entry of cases) {
    assert.equal(entry.format, 'r9-river-case-v1');
    assert.ok(Number.isInteger(entry.block) && entry.block >= 0 && entry.block < RIVER_BLOCKS);
    assert.ok(Number.isInteger(entry.index) && entry.index >= 0 && entry.index < RIVER_CASES_PER_BLOCK);
    const key = `${String(entry.block)}:${String(entry.index)}`;
    assert.ok(!caseKeySet.has(key), `Duplicate public river case ${key}.`);
    caseKeySet.add(key);
  }
  for (const row of rows) {
    assert.equal(row.format, 'r9-river-paired-cost-v1');
    assert.ok(Number.isInteger(row.block) && row.block >= 0 && row.block < RIVER_BLOCKS);
    assert.ok(Number.isInteger(row.index) && row.index >= 0 && row.index < RIVER_CASES_PER_BLOCK);
    assert.equal(row.decisions, DECISIONS_PER_CASE);
    for (const [label, value] of Object.entries({
      baselineCostPerPot: row.baselineCostPerPot,
      guardedCostPerPot: row.guardedCostPerPot,
      r3ChangedFromSolid: row.r3ChangedFromSolid,
      guardedChangedFromSolid: row.guardedChangedFromSolid,
      guardedChangedFromR3: row.guardedChangedFromR3,
    })) validateFiniteNonnegative(value, label);
    const key = `${String(row.block)}:${String(row.index)}`;
    assert.ok(!dataKeySet.has(key), `Duplicate river summary ${key}.`);
    assert.ok(caseMap.has(key), `No public case fixture for river summary ${key}.`);
    dataKeySet.add(key);
    decisions += row.decisions;
    baselineCosts.push(row.baselineCostPerPot);
    guardedCosts.push(row.guardedCostPerPot);
    r3ChangedFromSolid += row.r3ChangedFromSolid;
    guardedChangedFromSolid += row.guardedChangedFromSolid;
    guardedChangedFromR3 += row.guardedChangedFromR3;
  }
  assert.equal(dataKeySet.size, RIVER_BLOCKS * RIVER_CASES_PER_BLOCK);

  for (let block = 0; block < RIVER_BLOCKS; block += 1) {
    const paired = rows.filter((row) => row.block === block);
    assert.equal(paired.length, RIVER_CASES_PER_BLOCK, `River block ${String(block)} must contain eight cases.`);
    blockMeans.push({
      block,
      costReductionPerPot: mean(paired.map((row) => row.baselineCostPerPot - row.guardedCostPerPot)),
    });
  }

  return {
    originalDesign: '32 independently seeded blocks × 8 boards × 16 paired policy variates',
    boards: rows.length,
    decisions,
    independentClusters: RIVER_BLOCKS,
    meanCostPerPot: {
      baseline: mean(baselineCosts),
      guarded: mean(guardedCosts),
    },
    reduction: tInterval(blockMeans.map((row) => row.costReductionPerPot), RIVER_T_CRITICAL_95),
    actionCountersFromAvailableSummaries: {
      r3ChangedFromSolid,
      guardedChangedFromSolid,
      guardedChangedFromR3,
    },
    blockMeans,
    interval: 'Two-sided 95% t interval across the 32 frozen seed-block means (df=31).',
    replayLimit: 'This is an exact recomputation from 256×16 paired cost observations reduced to per-board costs; it does not rerun the historical solver or poker decisions.',
  };
}

function closeEnough(actual: number, expected: number, label: string): void {
  assert.ok(Math.abs(actual - expected) <= 1e-12, `${label} mismatch: got ${actual}, expected ${expected}.`);
}

function comparePublished(result: ReturnType<typeof buildResult>, published: Record<string, unknown>) {
  const publishedRiver = published['riverCheckOrAllIn'] as Record<string, unknown>;
  const publishedTable = published['completeSixSeatHands'] as Record<string, unknown>;
  const riverCosts = publishedRiver['withoutGuard'] as number;
  const guardedCost = publishedRiver['withGuard'] as number;
  const reduction = publishedRiver['reduction'] as number;
  const reductionCI = publishedRiver['reduction95PercentInterval'] as number[];
  const tableDifference = publishedTable['difference'] as number;
  const tableCI = publishedTable['paired95PercentInterval'] as number[];
  const preventedOverrides = publishedTable['preventedOverrides'] as number;

  closeEnough(result.river.meanCostPerPot.baseline, riverCosts, 'river baseline cost');
  closeEnough(result.river.meanCostPerPot.guarded, guardedCost, 'river guarded cost');
  closeEnough(result.river.reduction.mean, reduction, 'river reduction');
  closeEnough(result.river.reduction.low, reductionCI[0] as number, 'river CI low');
  closeEnough(result.river.reduction.high, reductionCI[1] as number, 'river CI high');
  closeEnough(result.sixSeat.primary.mean, tableDifference, 'six-seat difference');
  closeEnough(result.sixSeat.primary.low, tableCI[0] as number, 'six-seat CI low');
  closeEnough(result.sixSeat.primary.high, tableCI[1] as number, 'six-seat CI high');
  assert.equal(result.sixSeat.guardCounters.coldShovesPrevented, preventedOverrides);
}

function buildResult() {
  const here = fileURLToPath(import.meta.url);
  const base = resolve(here, '..');
  const sixPath = resolve(base, 'fixtures/six-seat-paired-payout-diffs-v2.jsonl');
  const riverPath = resolve(base, 'fixtures/river-paired-costs-v1.jsonl');
  const casesPath = resolve(base, 'fixtures/river-cases-v1.jsonl');
  const sixBytes = readFileSync(sixPath);
  const riverBytes = readFileSync(riverPath);
  const casesBytes = readFileSync(casesPath);
  const sixSeat = summarizeSixSeat(readJsonl<SixSeatPayoutPair>(sixPath));
  const river = summarizeRiver(readJsonl<RiverPair>(riverPath), readJsonl<PublicRiverCase>(casesPath));
  return {
    format: 'r9-research-reaggregation-v1',
    inputSha256: {
      sixSeatPairedPayoutDiffs: sha256(sixBytes),
      riverPairedCosts: sha256(riverBytes),
      riverCases: sha256(casesBytes),
    },
    sixSeat,
    river,
  };
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const result = buildResult();
  if (process.argv.includes('--verify-published')) {
    const referencePath = resolve(fileURLToPath(import.meta.url), '../../../docs/verification/r9-river.json');
    comparePublished(result, JSON.parse(readFileSync(referencePath, 'utf8')) as Record<string, unknown>);
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export { buildResult, summarizeRiver, summarizeSixSeat, type RiverPair, type SixSeatPayoutPair };
