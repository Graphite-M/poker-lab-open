import assert from 'node:assert/strict';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';

const EXCLUDED_DIAGNOSTIC = 'unguardedWouldOverride';
const [originalPath, correctedPath] = process.argv.slice(2);
if (originalPath === undefined || correctedPath === undefined) {
  throw new Error('Usage: pnpm exec tsx scripts/r9-open-table/compare.ts <original.jsonl> <corrected.jsonl>');
}

async function* jsonLines(path: string): AsyncGenerator<Record<string, unknown>> {
  const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
  for await (const line of lines) {
    if (line.length > 0) yield JSON.parse(line) as Record<string, unknown>;
  }
}

async function main(): Promise<void> {
  const original = jsonLines(originalPath);
  const corrected = jsonLines(correctedPath);
  let comparedRows = 0;
  let changedDiagnosticRows = 0;
  let originalDiagnosticTotal = 0;
  let correctedDiagnosticTotal = 0;
  const styleRows = new Map<string, { original: number; corrected: number; changed: number }>();
  const pairKeys = new Set<string>();

  while (true) {
    const [left, right] = await Promise.all([original.next(), corrected.next()]);
    if (left.done || right.done) {
      assert.equal(left.done, right.done, 'the raw files must contain the same number of rows');
      break;
    }

    const before = left.value;
    const after = right.value;
    const pairKey = `${String(before.style)}:${String(before.blockSeed)}:${String(before.handIndex)}`;
    assert.equal(pairKeys.has(pairKey), false, `duplicate original pair ${pairKey}`);
    pairKeys.add(pairKey);
    assert.equal(`${String(after.style)}:${String(after.blockSeed)}:${String(after.handIndex)}`, pairKey, 'row order and pair identity must match');
    assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort(), `field set differs for ${pairKey}`);

    for (const key of Object.keys(before)) {
      if (key === EXCLUDED_DIAGNOSTIC) continue;
      assert.deepEqual(after[key], before[key], `unexpected per-hand difference in ${key} for ${pairKey}`);
    }

    const oldValue = before[EXCLUDED_DIAGNOSTIC];
    const newValue = after[EXCLUDED_DIAGNOSTIC];
    assert.equal(Number.isInteger(oldValue) && Number(oldValue) >= 0, true, `bad original diagnostic for ${pairKey}`);
    assert.equal(Number.isInteger(newValue) && Number(newValue) >= 0, true, `bad corrected diagnostic for ${pairKey}`);
    const style = String(before.style);
    const totals = styleRows.get(style) ?? { original: 0, corrected: 0, changed: 0 };
    totals.original += Number(oldValue);
    totals.corrected += Number(newValue);
    totals.changed += Number(oldValue !== newValue);
    styleRows.set(style, totals);
    originalDiagnosticTotal += Number(oldValue);
    correctedDiagnosticTotal += Number(newValue);
    changedDiagnosticRows += Number(oldValue !== newValue);
    comparedRows += 1;
  }

  assert.equal(comparedRows, 211_200, 'expected all 211,200 registered paired deals');
  assert.equal(pairKeys.size, comparedRows, 'expected unique style/seed/hand keys');
  assert.deepEqual([...styleRows.keys()].sort(), ['maniac', 'rock', 'solid', 'station']);
  for (const [style, counts] of styleRows) {
    assert.equal(counts.original > 0, true, `expected a nonempty original diagnostic count for ${style}`);
    assert.equal(counts.corrected > 0, true, `expected a nonempty corrected diagnostic count for ${style}`);
  }

  process.stdout.write(`${JSON.stringify({
    comparedRows,
    rowsMatchingEveryFieldExceptDiagnostic: comparedRows,
    allowedDifference: EXCLUDED_DIAGNOSTIC,
    changedDiagnosticRows,
    originalDiagnosticTotal,
    correctedDiagnosticTotal,
    perStyleDiagnosticTotals: Object.fromEntries(styleRows),
  }, null, 2)}\n`);
}

await main();
