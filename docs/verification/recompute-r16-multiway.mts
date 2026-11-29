import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { createRng } from '../../src/core/cards.ts';

const record = JSON.parse(await readFile(new URL('./r16-multiway-1.3.0.json', import.meta.url), 'utf8'));
type Session = [string, string, number, number, string, number, number];
const sessions: Session[] = record.sessions;
assert.equal(sessions.length, 512);
assert.equal(new Set(sessions.map(row => row[4])).size, sessions.length);
const hands = record.handsPerSession * sessions.length;
const toBbPer100 = 100 / (record.handsPerSession * record.chipBigBlind);
const groups = new Map<string, number[]>();
let baseline = 0;
let candidate = 0;
for (const [field, profile, , , , before, after] of sessions) {
  const key = field + '/' + profile;
  const group = groups.get(key) ?? [];
  group.push((after - before) * toBbPer100);
  groups.set(key, group);
  baseline += before;
  candidate += after;
}
assert.equal(groups.size, 8);
for (const group of groups.values()) assert.equal(group.length, 64);

const rng = createRng(record.bootstrapSeed);
const draws: number[] = [];
for (let i = 0; i < record.bootstrapSamples; i++) {
  let total = 0;
  for (const group of groups.values()) {
    for (let j = 0; j < group.length; j++) total += group[Math.floor(rng() * group.length)];
  }
  draws.push(total / sessions.length);
}
draws.sort((a, b) => a - b);
function p95Us(histogram: [number, number][]): number {
  const count = histogram.reduce((sum, [, n]) => sum + n, 0);
  const rank = Math.ceil(0.95 * count);
  let seen = 0;
  for (const [ns, n] of histogram) {
    seen += n;
    if (seen >= rank) return ns / 1000;
  }
  throw new Error('Missing decision times');
}
const factor = 100 / (record.chipBigBlind * hands);
const timings = record.latencyHistograms;
console.log(JSON.stringify({
  pairedHands: hands, baselineBb100: baseline * factor, candidateBb100: candidate * factor,
  deltaBb100: (candidate - baseline) * factor,
  ci95: [draws[Math.ceil(draws.length * .025) - 1], draws[Math.ceil(draws.length * .975) - 1]],
  p95Us: [p95Us(timings.v121.all), p95Us(timings.v130.all)],
  multiwayP95Us: [p95Us(timings.v121.multiway), p95Us(timings.v130.multiway)],
}, null, 2));
