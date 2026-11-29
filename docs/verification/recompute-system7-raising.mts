#!/usr/bin/env -S node --import=tsx
import { readFile } from 'node:fs/promises';
import { pairedBootstrapMaxT } from '../../scripts/open-arena.ts';

const dataUrl = new URL('./system7-raising-24-session-summary.json', import.meta.url);
const data = JSON.parse(await readFile(dataUrl, 'utf8'));
const rows = data.anonymousSessionAggregatesBbPer100;
if (!Array.isArray(rows) || rows.length !== 24) throw new Error('Expected 24 anonymous paired-session aggregates');

const sessions = rows.map(({ session, ...arms }) => ({
  sessionId: `session-${session}`,
  stratum: data.design.inference.bootstrapStratum,
  arms,
}));
const result = pairedBootstrapMaxT(
  sessions,
  ['r14-open', 'r15-open', 'r16-open'],
  'fixed-solid',
  data.design.inference.replicates,
  Number.parseInt(data.design.inference.bootstrapSeed, 16),
);

const tolerance = 1e-9;
const expected = data.pairedContrastsVsFixedSolid;
const policyMeansBbPer100 = Object.fromEntries(
  ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'].map((arm) => [
    arm,
    sessions.reduce((sum, session) => sum + session.arms[arm], 0) / sessions.length,
  ]),
);
for (const [arm, mean] of Object.entries(policyMeansBbPer100)) {
  if (Math.abs(mean - data.arms[arm].meanBbPer100) > tolerance) {
    throw new Error(`${arm} mean does not match the recorded result`);
  }
}
for (const arm of ['r14-open', 'r15-open', 'r16-open']) {
  const actual = result.intervals[arm];
  const recorded = expected[arm];
  if (!actual || !recorded) throw new Error(`Missing contrast: ${arm}`);
  const values = [
    [actual.mean, recorded.meanDifferenceBbPer100],
    [actual.standardError, recorded.standardError],
    [actual.ci95Simultaneous[0], recorded.simultaneous95PercentCI[0]],
    [actual.ci95Simultaneous[1], recorded.simultaneous95PercentCI[1]],
  ];
  if (values.some(([left, right]) => Math.abs(left - right) > tolerance)) {
    throw new Error(`${arm} does not match the recorded contrast within ${tolerance}: ${JSON.stringify({ actual, recorded })}`);
  }
}
if (Math.abs(result.maxT95CriticalValue - data.design.inference.maxT95CriticalValue) > tolerance) {
  throw new Error('The max-|t| critical value does not match the recorded result');
}

console.log(JSON.stringify({
  sessions: rows.length,
  bootstrapReplicates: data.design.inference.replicates,
  policyMeansBbPer100,
  maxT95CriticalValue: result.maxT95CriticalValue,
  contrasts: result.intervals,
}, null, 2));
