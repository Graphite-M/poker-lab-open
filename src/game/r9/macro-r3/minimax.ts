/* LEM Poker Lite Macro R3 3.0.0-r3; Apache-2.0. No algorithm changes. */
/* eslint-disable @typescript-eslint/no-non-null-assertion -- retained from the licensed, tested R3 implementation. */
export type MinimaxSolution = {
  /** Probability for each column action; minimizes the worst row loss. */
  strategy: number[];
  /** Probability for each row model; maximizes the guaranteed loss. */
  adversary: number[];
  /** max_i L_i x */
  upper: number;
  /** min_a q^T L_a */
  lower: number;
  /** upper - lower, clamped at zero for round-off below machine precision. */
  gap: number;
};

const MAX_ROWS = 18;
const MAX_COLS = 5;
const PIVOT_EPSILON = 1e-12;
const FEASIBILITY_EPSILON = 2e-9;
const GAP_EPSILON = 2e-8;
const MAX_PIVOTS = 100_000;

type PackingResult = {
  primal: number[];
  dual: number[];
  objective: number;
};

/**
 * Solve max 1ᵀy subject to A y ≤ 1, y ≥ 0.
 *
 * A is strictly positive, so the all-slack basis is feasible and no phase-I
 * artificials are needed. The tableau uses Bland's entering and leaving rules
 * to avoid cycling on duplicate or degenerate constraints.
 */
function solvePositivePacking(matrix: readonly (readonly number[])[]): PackingResult {
  const rowCount = matrix.length;
  const columnCount = matrix[0]?.length ?? 0;
  const variableCount = columnCount + rowCount;
  const rhs = variableCount;
  const tableau = Array.from({ length: rowCount + 1 }, () => Array<number>(variableCount + 1).fill(0));
  const basis = Array.from({ length: rowCount }, (_, row) => columnCount + row);

  for (let row = 0; row < rowCount; row += 1) {
    for (let column = 0; column < columnCount; column += 1) {
      tableau[row]![column] = matrix[row]![column] as number;
    }
    tableau[row]![columnCount + row] = 1;
    tableau[row]![rhs] = 1;
  }
  for (let column = 0; column < columnCount; column += 1) tableau[rowCount]![column] = -1;

  let pivots = 0;
  while (pivots < MAX_PIVOTS) {
    // Bland: the first negative reduced cost is the entering variable.
    let entering = -1;
    for (let column = 0; column < variableCount; column += 1) {
      if ((tableau[rowCount]![column] as number) < -PIVOT_EPSILON) {
        entering = column;
        break;
      }
    }
    if (entering < 0) break;

    let leaving = -1;
    let bestRatio = Number.POSITIVE_INFINITY;
    for (let row = 0; row < rowCount; row += 1) {
      const coefficient = tableau[row]![entering] as number;
      if (coefficient <= PIVOT_EPSILON) continue;
      const ratio = (tableau[row]![rhs] as number) / coefficient;
      if (
        ratio < bestRatio - PIVOT_EPSILON ||
        (Math.abs(ratio - bestRatio) <= PIVOT_EPSILON &&
          (leaving < 0 || (basis[row] as number) < (basis[leaving] as number)))
      ) {
        leaving = row;
        bestRatio = ratio;
      }
    }
    if (leaving < 0) throw new Error('Positive packing LP became unbounded');

    const pivot = tableau[leaving]![entering] as number;
    for (let column = 0; column <= rhs; column += 1) {
      tableau[leaving]![column] = (tableau[leaving]![column] as number) / pivot;
    }
    tableau[leaving]![entering] = 1;

    for (let row = 0; row <= rowCount; row += 1) {
      if (row === leaving) continue;
      const factor = tableau[row]![entering] as number;
      if (Math.abs(factor) <= PIVOT_EPSILON) {
        tableau[row]![entering] = 0;
        continue;
      }
      for (let column = 0; column <= rhs; column += 1) {
        tableau[row]![column] = (tableau[row]![column] as number) - factor * (tableau[leaving]![column] as number);
      }
      tableau[row]![entering] = 0;
    }
    basis[leaving] = entering;
    pivots += 1;
  }

  if (pivots >= MAX_PIVOTS) throw new Error('Positive packing LP exceeded the pivot limit');

  const allVariables = Array<number>(variableCount).fill(0);
  for (let row = 0; row < rowCount; row += 1) {
    const value = tableau[row]![rhs] as number;
    if (value < -FEASIBILITY_EPSILON) throw new Error('Simplex returned an infeasible basic solution');
    allVariables[basis[row] as number] = value > 0 ? value : 0;
  }
  const primal = allVariables.slice(0, columnCount);
  // For this maximization tableau, the final objective row's slack columns are
  // the dual multipliers π = c_BᵀB⁻¹.
  const dual = Array.from({ length: rowCount }, (_, row) => {
    const value = tableau[rowCount]![columnCount + row] as number;
    if (value < -FEASIBILITY_EPSILON) throw new Error('Simplex returned a negative dual multiplier');
    return value > 0 ? value : 0;
  });
  const objective = tableau[rowCount]![rhs] as number;
  if (!Number.isFinite(objective) || objective <= 0) throw new Error('Positive packing LP has an invalid objective');

  return { primal, dual, objective };
}

function probabilityVector(values: readonly number[], name: string): number[] {
  const cleaned = values.map((value) => {
    if (!Number.isFinite(value) || value < -FEASIBILITY_EPSILON) {
      throw new Error(`${name} contains an invalid probability`);
    }
    return value > 0 ? value : 0;
  });
  const total = cleaned.reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total <= 0) throw new Error(`${name} has no probability mass`);
  const result = cleaned.map((value) => value / total);
  const correctionIndex = result.reduce((best, value, index) => (value > result[best]! ? index : best), 0);
  result[correctionIndex] = (result[correctionIndex] as number) + (1 - result.reduce((sum, value) => sum + value, 0));
  return result;
}

/**
 * Solve a finite zero-sum loss game. Rows are adversary models; columns are
 * legal actions. The returned column strategy minimizes the largest expected
 * loss, and the row strategy is its dual maximin certificate.
 */
export function solveMinimax(loss: number[][]): MinimaxSolution {
  if (!Array.isArray(loss) || loss.length === 0 || loss.length > MAX_ROWS) {
    throw new RangeError(`loss must have between 1 and ${MAX_ROWS} rows`);
  }
  const columnCount = loss[0]?.length ?? 0;
  if (columnCount === 0 || columnCount > MAX_COLS) {
    throw new RangeError(`loss must have between 1 and ${MAX_COLS} columns`);
  }
  let scale = 0;
  let minimum = Number.POSITIVE_INFINITY;
  const copied: number[][] = [];
  for (let row = 0; row < loss.length; row += 1) {
    const values = loss[row];
    if (!Array.isArray(values) || values.length !== columnCount) throw new RangeError('loss must be rectangular');
    const result = values.map((value) => {
      if (!Number.isFinite(value)) throw new RangeError('loss values must be finite numbers');
      scale = Math.max(scale, Math.abs(value));
      return value;
    });
    copied.push(result);
  }

  if (scale === 0) {
    return {
      strategy: Array<number>(columnCount).fill(1 / columnCount),
      adversary: Array<number>(loss.length).fill(1 / loss.length),
      upper: 0,
      lower: 0,
      gap: 0,
    };
  }

  const normalized = copied.map((row) => row.map((value) => {
    const scaled = value / scale;
    minimum = Math.min(minimum, scaled);
    return scaled;
  }));
  // A positive translation leaves optimal strategies unchanged and makes the
  // primal/dual pair a feasible packing/covering LP with an all-slack basis.
  const shift = 1 - minimum;
  const positive = normalized.map((row) => row.map((value) => value + shift));
  const solved = solvePositivePacking(positive);
  const strategy = probabilityVector(solved.primal, 'strategy');
  const adversary = probabilityVector(solved.dual, 'adversary');

  const primalMass = solved.primal.reduce((sum, value) => sum + value, 0);
  const dualMass = solved.dual.reduce((sum, value) => sum + value, 0);
  if (Math.abs(primalMass - dualMass) > FEASIBILITY_EPSILON * Math.max(1, primalMass, dualMass)) {
    throw new Error('Primal and dual packing objectives disagree');
  }
  for (let row = 0; row < positive.length; row += 1) {
    const usage = positive[row]!.reduce((sum, value, column) => sum + value * solved.primal[column]!, 0);
    if (usage > 1 + FEASIBILITY_EPSILON) throw new Error('Primal packing constraint failed');
  }
  for (let column = 0; column < columnCount; column += 1) {
    const coverage = positive.reduce((sum, row, index) => sum + row[column]! * solved.dual[index]!, 0);
    if (coverage < 1 - FEASIBILITY_EPSILON) throw new Error('Dual covering constraint failed');
  }

  const rowPayoffs = normalized.map((row) => row.reduce((sum, value, column) => sum + value * strategy[column]!, 0));
  const actionPayoffs = Array.from({ length: columnCount }, (_, column) =>
    normalized.reduce((sum, row, index) => sum + adversary[index]! * row[column]!, 0),
  );
  const upperNormalized = Math.max(...rowPayoffs);
  const lowerNormalized = Math.min(...actionPayoffs);
  const normalizedGap = upperNormalized - lowerNormalized;
  if (!Number.isFinite(normalizedGap) || normalizedGap < -GAP_EPSILON || normalizedGap > GAP_EPSILON) {
    throw new Error(`Minimax primal-dual gap check failed: ${String(normalizedGap)}`);
  }

  const upper = upperNormalized * scale;
  const lower = lowerNormalized * scale;
  const gap = Math.max(0, upper - lower);
  if (![upper, lower, gap].every(Number.isFinite)) throw new Error('Minimax value overflowed');
  return { strategy, adversary, upper, lower, gap };
}
