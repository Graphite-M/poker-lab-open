import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

interface PayoffRow {
  format: 'r9-river-payoff-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: [string, string];
  legalPairCount: number;
  showdown: number[][];
  heroRangeHash: string;
  opponentRangeHash: string;
}

interface SolutionRow {
  format: 'r9-river-solution-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  gameValuePerPot: number;
  bestResponseLowerPerPot: number;
  bestResponseUpperPerPot: number;
  lpGapPerPot: number;
  targetCheckEVPerPot: number;
  targetShoveEVPerPot: number;
  targetDecisionGapPerPot: number;
  targetShoveFrequency: number;
}

interface PairedCostRow {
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

interface SnapshotAction { base: boolean; guard: boolean; r3: boolean }
interface SnapshotRow {
  b: number;
  k: number;
  seed: number;
  board: string[];
  hero: string[];
  check: number;
  shove: number;
  gap: number;
  traces: Array<{ key: number; actions: SnapshotAction }>;
}

interface BoardActionCount {
  block: number;
  index: number;
  unguardedShoves: number;
  guardedShoves: number;
  trials: number;
}

const TOLERANCE = 1e-8;
const RIVER_T_CRITICAL_95 = 2.0395134464;

function hash(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function readJsonl<T>(path: string): T[] {
  return readFileSync(path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as T);
}

function parseArgs(): { games: string; solutions: string; pairedCosts: string; actionCounts: string; snapshot?: string; outDir: string } {
  const values = new Map(process.argv.slice(2).map((arg) => {
    const split = arg.indexOf('=');
    return split < 0 ? [arg, ''] : [arg.slice(0, split), arg.slice(split + 1)];
  }));
  const required = (key: string, fallback: string): string => values.get(key) || fallback;
  return {
    games: resolve(required('--games', 'outputs/r9-river-solver/games.jsonl')),
    solutions: resolve(required('--solutions', 'outputs/r9-river-solver/solutions.jsonl')),
    pairedCosts: resolve(required('--paired-costs', 'scripts/r9-study/fixtures/river-paired-costs-v1.jsonl')),
    actionCounts: resolve(required('--action-counts', 'outputs/r9-river-solver/action-counts.json')),
    ...(values.get('--snapshot') ? { snapshot: resolve(values.get('--snapshot') as string) } : {}),
    outDir: resolve(required('--out-dir', 'outputs/r9-river-solver/evaluation')),
  };
}

function cost(check: number, shove: number, actionShove: boolean): number {
  return Math.max(check, shove) - (actionShove ? shove : check);
}

function close(left: number, right: number, tolerance = TOLERANCE): boolean {
  return Math.abs(left - right) <= tolerance;
}

function stableWrite(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    assert.equal(readFileSync(path, 'utf8'), text, `Existing output differs: ${path}`);
  } else {
    writeFileSync(path, text, { flag: 'wx' });
  }
}

function mean(values: readonly number[]): number {
  assert.ok(values.length > 0);
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function sampleSd(values: readonly number[]): number {
  assert.ok(values.length > 1, 'A paired interval needs at least two seed blocks');
  const center = mean(values);
  return Math.sqrt(values.reduce((total, value) => total + (value - center) ** 2, 0) / (values.length - 1));
}

function tInterval(values: readonly number[], critical: number): { mean: number; low: number; high: number } {
  const estimate = mean(values);
  const halfWidth = critical * sampleSd(values) / Math.sqrt(values.length);
  return { mean: estimate, low: estimate - halfWidth, high: estimate + halfWidth };
}

function costFromShoveCount(check: number, shove: number, shoves: number, trials: number): number {
  assert.ok(Number.isInteger(shoves) && shoves >= 0 && shoves <= trials);
  assert.ok(Number.isInteger(trials) && trials > 0);
  const maxValue = Math.max(check, shove);
  const chosenTotal = (trials - shoves) * check + shoves * shove;
  return maxValue - chosenTotal / trials;
}

const args = parseArgs();
const games = readJsonl<PayoffRow>(args.games);
const solutions = readJsonl<SolutionRow>(args.solutions);
const paired = readJsonl<PairedCostRow>(args.pairedCosts);
const boardCounts = JSON.parse(readFileSync(args.actionCounts, 'utf8')) as BoardActionCount[];
assert.equal(games.length, 256);
assert.equal(solutions.length, 256);
assert.equal(paired.length, 256);
assert.equal(boardCounts.length, 256);
const snapshotRows = args.snapshot ? readJsonl<SnapshotRow>(args.snapshot) : undefined;
if (snapshotRows) assert.equal(snapshotRows.length, 256);

const rows = [];
const solverDiffs = { check: 0, shove: 0, lpGap: 0 };
let shoveEvDifferences = 0;
const costDiffs = { r3: 0, guard: 0 };
const totalCosts = { r3: 0, guard: 0 };
const freshCosts = { r3: [] as number[], guard: [] as number[] };
const historicalCosts = { r3: [] as number[], guard: [] as number[] };
const costDifference = { r3: [] as number[], guard: [] as number[] };
const blockFresh = new Map<number, { r3: number[]; guard: number[] }>();
const blockHistorical = new Map<number, { r3: number[]; guard: number[] }>();
const actionCounts = { checkBetter: 0, shoveBetter: 0, tie: 0 };
const largestLpGapPerPot = { value: 0, id: '' };

for (let offset = 0; offset < games.length; offset += 1) {
  const game = games[offset];
  const solution = solutions[offset];
  const reference = paired[offset];
  const boardCount = boardCounts[offset];
  assert.ok(game && solution && reference);
  assert.ok(boardCount);
  assert.equal(solution.id, game.id);
  assert.equal(reference.block, game.block);
  assert.equal(reference.index, game.index);
  assert.equal(solution.block, game.block);
  assert.equal(solution.index, game.index);
  assert.equal(solution.seed, game.seed);
  assert.equal(game.format, 'r9-river-payoff-v1');
  assert.equal(solution.format, 'r9-river-solution-v1');
  assert.equal(reference.format, 'r9-river-paired-cost-v1');
  assert.equal(reference.decisions, 16);
  assert.equal(boardCount.block, game.block);
  assert.equal(boardCount.index, game.index);
  assert.equal(boardCount.trials, 16);
  assert.ok(Number.isInteger(boardCount.unguardedShoves) && boardCount.unguardedShoves >= 0 && boardCount.unguardedShoves <= boardCount.trials);
  assert.ok(Number.isInteger(boardCount.guardedShoves) && boardCount.guardedShoves >= 0 && boardCount.guardedShoves <= boardCount.trials);

  const freshR3Cost = costFromShoveCount(
    solution.targetCheckEVPerPot,
    solution.targetShoveEVPerPot,
    boardCount.unguardedShoves,
    boardCount.trials,
  );
  const freshGuardCost = costFromShoveCount(
    solution.targetCheckEVPerPot,
    solution.targetShoveEVPerPot,
    boardCount.guardedShoves,
    boardCount.trials,
  );
  freshCosts.r3.push(freshR3Cost);
  freshCosts.guard.push(freshGuardCost);
  historicalCosts.r3.push(reference.baselineCostPerPot);
  historicalCosts.guard.push(reference.guardedCostPerPot);
  costDifference.r3.push(freshR3Cost - reference.baselineCostPerPot);
  costDifference.guard.push(freshGuardCost - reference.guardedCostPerPot);
  const freshBlock = blockFresh.get(game.block) ?? { r3: [], guard: [] };
  freshBlock.r3.push(freshR3Cost);
  freshBlock.guard.push(freshGuardCost);
  blockFresh.set(game.block, freshBlock);
  const historicalBlock = blockHistorical.get(game.block) ?? { r3: [], guard: [] };
  historicalBlock.r3.push(reference.baselineCostPerPot);
  historicalBlock.guard.push(reference.guardedCostPerPot);
  blockHistorical.set(game.block, historicalBlock);

  if (solution.targetShoveEVPerPot > solution.targetCheckEVPerPot + TOLERANCE) actionCounts.shoveBetter += 1;
  else if (solution.targetCheckEVPerPot > solution.targetShoveEVPerPot + TOLERANCE) actionCounts.checkBetter += 1;
  else actionCounts.tie += 1;
  if (solution.lpGapPerPot > largestLpGapPerPot.value) {
    largestLpGapPerPot.value = solution.lpGapPerPot;
    largestLpGapPerPot.id = game.id;
  }

  let snapshotComparison: Record<string, number | boolean> | null = null;
  if (snapshotRows) {
    const snapshot = snapshotRows[offset];
    assert.ok(snapshot);
    assert.equal(snapshot.b, game.block);
    assert.equal(snapshot.k, game.index);
    assert.equal(snapshot.seed, game.seed);
    assert.deepEqual(snapshot.board, game.board);
    assert.deepEqual(snapshot.hero, game.hero);
    assert.equal(snapshot.traces.length, 16);

    const checkDiff = Math.abs(snapshot.check - solution.targetCheckEVPerPot);
    const shoveDiff = Math.abs(snapshot.shove - solution.targetShoveEVPerPot);
    const gapDiff = Math.abs(snapshot.gap - solution.lpGapPerPot);
    solverDiffs.check = Math.max(solverDiffs.check, checkDiff);
    solverDiffs.shove = Math.max(solverDiffs.shove, shoveDiff);
    solverDiffs.lpGap = Math.max(solverDiffs.lpGap, gapDiff);
    assert.ok(close(snapshot.check, solution.targetCheckEVPerPot), `${game.id}: check EV mismatch`);
    assert.ok(close(snapshot.gap, solution.lpGapPerPot), `${game.id}: LP gap mismatch`);
    if (shoveDiff > TOLERANCE) shoveEvDifferences += 1;

    const r3Costs = snapshot.traces.map((trace) => cost(snapshot.check, snapshot.shove, trace.actions.r3));
    const guardCosts = snapshot.traces.map((trace) => cost(snapshot.check, snapshot.shove, trace.actions.guard));
    const r3Cost = mean(r3Costs);
    const guardCost = mean(guardCosts);
    const r3Diff = Math.abs(r3Cost - reference.baselineCostPerPot);
    const guardDiff = Math.abs(guardCost - reference.guardedCostPerPot);
    costDiffs.r3 = Math.max(costDiffs.r3, r3Diff);
    costDiffs.guard = Math.max(costDiffs.guard, guardDiff);
    assert.ok(close(r3Cost, reference.baselineCostPerPot), `${game.id}: R3 cost summary mismatch`);
    assert.ok(close(guardCost, reference.guardedCostPerPot), `${game.id}: guarded cost summary mismatch`);
    totalCosts.r3 += r3Cost;
    totalCosts.guard += guardCost;
    snapshotComparison = {
      checkEvAbsDiffPerPot: checkDiff,
      shoveEvAbsDiffPerPot: shoveDiff,
      lpGapAbsDiffPerPot: gapDiff,
      r3CostPerPot: r3Cost,
      r3CostAbsDiffPerPot: r3Diff,
      guardedCostPerPot: guardCost,
      guardedCostAbsDiffPerPot: guardDiff,
      matchesGameAndCostEvidence: checkDiff <= TOLERANCE && gapDiff <= TOLERANCE && r3Diff <= TOLERANCE && guardDiff <= TOLERANCE,
      historicalShoveEVMatchesThisEquilibrium: shoveDiff <= TOLERANCE,
    };
  }

  rows.push({
    format: 'r9-river-solver-result-v1',
    id: game.id,
    block: game.block,
    index: game.index,
    seed: game.seed,
    board: game.board,
    hero: game.hero,
    rangeSize: 12,
    legalPairCount: game.legalPairCount,
    heroRangeHash: game.heroRangeHash,
    opponentRangeHash: game.opponentRangeHash,
    checkEVPerPot: solution.targetCheckEVPerPot,
    checkEVChips: solution.targetCheckEVPerPot * 100,
    shoveEVPerPot: solution.targetShoveEVPerPot,
    shoveEVChips: solution.targetShoveEVPerPot * 100,
    bestAction: solution.targetShoveEVPerPot > solution.targetCheckEVPerPot + TOLERANCE ? 'shove' : solution.targetCheckEVPerPot > solution.targetShoveEVPerPot + TOLERANCE ? 'check' : 'tie',
    actionGapPerPot: solution.targetDecisionGapPerPot,
    actionGapChips: solution.targetDecisionGapPerPot * 100,
    gameValuePerPot: solution.gameValuePerPot,
    bestResponseLowerPerPot: solution.bestResponseLowerPerPot,
    bestResponseUpperPerPot: solution.bestResponseUpperPerPot,
    lpGapPerPot: solution.lpGapPerPot,
    lpGapChips: solution.lpGapPerPot * 100,
    equilibriumShoveFrequencyForDealtHero: solution.targetShoveFrequency,
    freshReplayActions: {
      trialsPerArm: boardCount.trials,
      unguardedShoves: boardCount.unguardedShoves,
      guardedShoves: boardCount.guardedShoves,
    },
    freshCostPerPot: {
      unguardedR3: freshR3Cost,
      guardedR9: freshGuardCost,
    },
    historicalPairedCost: {
      decisions: reference.decisions,
      r3WithoutGuardPerPot: reference.baselineCostPerPot,
      guardedPerPot: reference.guardedCostPerPot,
      r3ChangedFromSolid: reference.r3ChangedFromSolid,
      guardedChangedFromSolid: reference.guardedChangedFromSolid,
      guardedChangedFromR3: reference.guardedChangedFromR3,
      freshMinusHistoricalR3PerPot: freshR3Cost - reference.baselineCostPerPot,
      freshMinusHistoricalGuardPerPot: freshGuardCost - reference.guardedCostPerPot,
    },
    ...(snapshotComparison ? { snapshotComparison } : {}),
  });
}

const freshBlockMeans = Array.from({ length: 32 }, (_, block) => {
  const fresh = blockFresh.get(block);
  const historic = blockHistorical.get(block);
  assert.ok(fresh && historic, `Missing cost rows for seed block ${String(block)}`);
  assert.equal(fresh.r3.length, 8);
  assert.equal(fresh.guard.length, 8);
  assert.equal(historic.r3.length, 8);
  assert.equal(historic.guard.length, 8);
  return {
    block,
    freshR3: mean(fresh.r3),
    freshGuard: mean(fresh.guard),
    historicR3: mean(historic.r3),
    historicGuard: mean(historic.guard),
  };
});
const freshReductionByBlock = freshBlockMeans.map((row) => row.freshR3 - row.freshGuard);
const historicalReductionByBlock = freshBlockMeans.map((row) => row.historicR3 - row.historicGuard);
const freshActionTotals = {
  trialsPerArm: boardCounts.reduce((total, row) => total + row.trials, 0),
  unguardedShoves: boardCounts.reduce((total, row) => total + row.unguardedShoves, 0),
  guardedShoves: boardCounts.reduce((total, row) => total + row.guardedShoves, 0),
};
const freshR3Mean = mean(freshCosts.r3);
const freshGuardMean = mean(freshCosts.guard);
const historicR3Mean = mean(historicalCosts.r3);
const historicGuardMean = mean(historicalCosts.guard);
const absoluteDeltas = {
  r3: costDifference.r3.map(Math.abs),
  guard: costDifference.guard.map(Math.abs),
};

const summary = {
  format: 'r9-river-solver-audit-v1',
  cases: rows.length,
  ranges: 'Exact deterministic 12x12 reference recipe; range card lists are not emitted.',
  solver: 'SciPy/HiGHS, independently recomputed best-response bounds',
  normalization: 'EVs are per 100-chip pot; chips fields multiply by 100.',
  pairedCostFixture: {
    sha256: hash(readFileSync(args.pairedCosts, 'utf8')),
    rows: paired.length,
    decisionsPerRow: 16,
    sourceFields: ['baselineCostPerPot', 'guardedCostPerPot'],
  },
  freshActionReplay: {
    sha256: hash(readFileSync(args.actionCounts, 'utf8')),
    boards: boardCounts.length,
    trialsPerArm: freshActionTotals.trialsPerArm,
    unguardedR3Shoves: freshActionTotals.unguardedShoves,
    guardedR9Shoves: freshActionTotals.guardedShoves,
    bothArmsUseTheSameFrozenVariates: true,
  },
  freshCostReaggregation: {
    formula: 'per board: max(checkEV,shoveEV) - mean(selectedEV from fresh action counts)',
    independentClusters: 32,
    interval: 'Two-sided 95% t interval across 32 seed-block means (df=31; critical=2.0395134464).',
    normalization: 'per 100-chip pot; multiply by 100 for chips per 100-chip pot',
    unguardedR3: {
      meanPerPot: freshR3Mean,
      meanChipsPer100Pot: freshR3Mean * 100,
      intervalPerPot: tInterval(freshBlockMeans.map((row) => row.freshR3), RIVER_T_CRITICAL_95),
    },
    guardedR9: {
      meanPerPot: freshGuardMean,
      meanChipsPer100Pot: freshGuardMean * 100,
      intervalPerPot: tInterval(freshBlockMeans.map((row) => row.freshGuard), RIVER_T_CRITICAL_95),
    },
    reductionR3MinusR9: {
      ...tInterval(freshReductionByBlock, RIVER_T_CRITICAL_95),
      meanChipsPer100Pot: mean(freshReductionByBlock) * 100,
      intervalChipsPer100Pot: {
        low: tInterval(freshReductionByBlock, RIVER_T_CRITICAL_95).low * 100,
        high: tInterval(freshReductionByBlock, RIVER_T_CRITICAL_95).high * 100,
      },
    },
    historicalReferenceFromPairedFixture: {
      unguardedR3MeanPerPot: historicR3Mean,
      guardedR9MeanPerPot: historicGuardMean,
      reductionR3MinusR9: tInterval(historicalReductionByBlock, RIVER_T_CRITICAL_95),
    },
    freshMinusHistorical: {
      unguardedR3: {
        mismatchedBoardsAtTolerance: costDifference.r3.filter((delta) => Math.abs(delta) > TOLERANCE).length,
        meanSignedPerPot: mean(costDifference.r3),
        maxAbsolutePerPot: Math.max(...absoluteDeltas.r3),
      },
      guardedR9: {
        mismatchedBoardsAtTolerance: costDifference.guard.filter((delta) => Math.abs(delta) > TOLERANCE).length,
        meanSignedPerPot: mean(costDifference.guard),
        maxAbsolutePerPot: Math.max(...absoluteDeltas.guard),
      },
    },
    snapshotActionCostReaggregation: snapshotRows ? {
      verifiedAgainstPublicPairedFixture: true,
      scope: 'The optional archived snapshot check only verifies historical EVs and historical cost aggregation; fresh costs above use the board-count replay input.',
    } : { verifiedAgainstPublicPairedFixture: false },
  },
  solverChecks: {
    maxLpGapPerPot: largestLpGapPerPot.value,
    maxLpGapChips: largestLpGapPerPot.value * 100,
    maxLpGapCase: largestLpGapPerPot.id,
    targetActionCounts: actionCounts,
    ...(snapshotRows ? {
      snapshotRowsCompared: snapshotRows.length,
      tolerancePerPot: TOLERANCE,
      maxCheckEvAbsDiffPerPot: solverDiffs.check,
      maxShoveEvAbsDiffPerPot: solverDiffs.shove,
      maxLpGapAbsDiffPerPot: solverDiffs.lpGap,
      shoveEvDifferencesAcrossEquilibria: shoveEvDifferences,
      maxR3CostAbsDiffPerPot: costDiffs.r3,
      maxGuardCostAbsDiffPerPot: costDiffs.guard,
      exactPairedReaggregation: {
        r3WithoutGuardMeanCostPerPot: totalCosts.r3 / rows.length,
        guardedMeanCostPerPot: totalCosts.guard / rows.length,
      },
    } : { snapshotRowsCompared: 0 }),
  },
};

const outRows = `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
const outSummary = `${JSON.stringify(summary, null, 2)}\n`;
stableWrite(resolve(args.outDir, 'board-results.jsonl'), outRows);
stableWrite(resolve(args.outDir, 'summary.json'), outSummary);
process.stdout.write(`${JSON.stringify(summary)}\n`);
