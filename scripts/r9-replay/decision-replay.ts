import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { adaptProfileToHero, createHeroTendencies } from '../../src/game/adaptive';
import { createRng, fullDeck, parseCard } from '../../src/core/cards';
import { BOTS, decide, styleBot } from '../../src/game/bots';
import { Hand, type DecisionView, type PlayerAction } from '../../src/game/engine';
import { createLearner } from '../../src/game/r9/macro-r3/learner';
import { createGuardedLearner } from '../../src/game/r9/guard';
import { createR9Agent } from '../../src/game/r9/agent';

interface RiverCase {
  format: 'r9-river-case-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: string[];
}

interface BitFingerprintFixture {
  format: string;
  caseFixtureSha256: string;
  historicalGuardSourceSha256: string;
  decisions: number;
  baseAllIns: number;
  guardedAllIns: number;
  baseAllInsKept: number;
  coldAllInOverridesPrevented: number;
  baseActionBitsSha256: string;
  historicalGuardActionBitsSha256: string;
  combinedBaseAndGuardBitsSha256: string;
}

interface BoardActionCounts {
  block: number;
  index: number;
  unguardedShoves: number;
  guardedShoves: number;
  trials: number;
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');
const boardCountsArgs = process.argv.slice(2).filter((argument) => argument.startsWith('--board-counts='));
assert.ok(boardCountsArgs.length <= 1, 'use --board-counts=PATH at most once');
const boardCountsArgument = boardCountsArgs[0]?.slice('--board-counts='.length);
assert.ok(boardCountsArgument !== '', 'provide a path after --board-counts=');
const boardCountsPath = boardCountsArgument === undefined ? undefined : resolve(process.cwd(), boardCountsArgument);
const fixturePath = resolve(repoRoot, 'scripts/r9-study/fixtures/river-cases-v1.jsonl');
const fixtureBytes = readFileSync(fixturePath);
const cases = fixtureBytes.toString('utf8').trimEnd().split('\n').map((line) => JSON.parse(line) as RiverCase);
assert.equal(cases.length, 256, 'expected 256 public synthetic cases');
const sourceManifest = JSON.parse(readFileSync(resolve(repoRoot, 'scripts/r9-study/fixtures/river-cases-v1.manifest.json'), 'utf8')) as {
  fixtureSha256: string;
  generatorSha256: string;
  fixtureBytes: number;
};
const fingerprintFixture = JSON.parse(readFileSync(new URL('./fixtures/river-decision-bits-v1.json', import.meta.url), 'utf8')) as BitFingerprintFixture;
assert.equal(fingerprintFixture.format, 'r9-river-decision-bitset-fingerprints-v1');
assert.equal(fingerprintFixture.historicalGuardSourceSha256,
  '1934d307183ba4d6a2d5b9e6cf11e0a619f021a0530d2d67d2c79f7b12ffb03e');

function sha256(value: Buffer | string): string {
  return createHash('sha256').update(value).digest('hex');
}

function trialKey(seed: number, k: number, r: number): number {
  return (Math.imul(seed, 0x6c8e9cf5) ^ Math.imul(k + 1, 0x297a2d39) ^ Math.imul(r + 1, 0x45d9f3b)) >>> 0;
}

function actionBit(action: PlayerAction): string {
  assert.ok(action.type === 'check' || (action.type === 'bet' && action.to === 100), 'river action must be check or all-in');
  return action.type === 'bet' ? '1' : '0';
}

function sameAction(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function viewFor(caseRow: RiverCase): DecisionView {
  const hero = caseRow.hero.map(parseCard);
  const board = caseRow.board.map(parseCard);
  const known = [...hero, ...board];
  assert.equal(known.length, 7);
  assert.equal(new Set(known).size, 7, `case ${caseRow.id} repeats a card`);
  const remaining = fullDeck().filter((card) => !known.includes(card));
  const deck = [hero[0], hero[1], remaining[0], remaining[1], ...board, ...remaining.slice(2)];
  assert.equal(deck.length, 52);

  const hand = new Hand({
    seats: [{ name: 'Agent', stack: 150 }, { name: 'Player', stack: 150 }],
    button: 0,
    smallBlind: 1,
    bigBlind: 2,
    rng: createRng(caseRow.seed),
    deck,
  });
  const history: PlayerAction[] = [
    { type: 'raise', to: 25 },
    { type: 'call' },
    { type: 'bet', to: 25 },
    { type: 'call' },
    { type: 'check' },
    { type: 'check' },
    { type: 'check' },
  ];
  for (const action of history) hand.act(action);
  const current = hand.view();
  assert.equal(current.street, 'river');
  assert.equal(current.seat, 0);
  assert.equal(current.pot, 100);
  assert.equal(current.stack, 100);
  assert.equal(current.opponents, 1);
  return { ...current, legal: { ...current.legal, minRaiseTo: current.legal.maxRaiseTo } };
}

let decisions = 0;
let actionMismatches = 0;
let baseActionsCheck = 0;
let baseActionsBet = 0;
let selectedChecks = 0;
let selectedBets = 0;
let preventedColdShoves = 0;
let baseAllIns = 0;
let guardedAllIns = 0;
let baseAllInsKept = 0;
const baseBits: string[] = [];
const guardedBits: string[] = [];
const productionBits: string[] = [];
const perBoardCounts: BoardActionCounts[] = [];

for (let caseIndex = 0; caseIndex < cases.length; caseIndex += 1) {
  const caseRow = cases[caseIndex];
  assert.ok(caseRow !== undefined);
  const expectedBlock = Math.floor(caseIndex / 8);
  const expectedIndex = caseIndex % 8;
  assert.deepEqual(
    { format: caseRow.format, id: caseRow.id, block: caseRow.block, index: caseRow.index, seed: caseRow.seed },
    {
      format: 'r9-river-case-v1',
      id: `b${String(expectedBlock).padStart(2, '0')}-k${String(expectedIndex).padStart(2, '0')}`,
      block: expectedBlock,
      index: expectedIndex,
      seed: 53_701_001 + expectedBlock,
    },
  );
  const view = viewFor(caseRow);
  const profile = adaptProfileToHero(BOTS.solid.profile, createHeroTendencies(), {
    heroInPot: true,
    street: view.street,
    canCheck: view.legal.canCheck,
    opponents: view.opponents,
    situation: view.situation,
    heroInBlinds: true,
  }).effective;
  let unguardedShoves = 0;
  let guardedShoves = 0;
  for (let trialIndex = 0; trialIndex < 16; trialIndex += 1) {
    const key = trialKey(caseRow.seed, caseRow.index, trialIndex);
    const base = decide(styleBot(profile, 'solid'), view, createRng(key));
    const strategyRandom = createRng((key ^ 0x5bd1e995) >>> 0)();
    const productionAgent = createR9Agent();
    const production = productionAgent.choose(view, 1, 1, { ...base }, strategyRandom);
    const unguarded = createLearner('r3').choose(view, 1, 1, { ...base }, strategyRandom);
    const reference = createGuardedLearner().choose(view, 1, 1, { ...base }, strategyRandom);
    const trace = productionAgent.trace();
    assert.ok(base.type === 'check' || (base.type === 'bet' && base.to === 100));
    assert.ok(production.type === 'check' || (production.type === 'bet' && production.to === 100));
    assert.ok(unguarded.type === 'check' || (unguarded.type === 'bet' && unguarded.to === 100));
    decisions += 1;
    actionMismatches += Number(!sameAction(production, reference));
    baseActionsCheck += Number(base.type === 'check');
    baseActionsBet += Number(base.type === 'bet');
    selectedChecks += Number(production.type === 'check');
    selectedBets += Number(production.type === 'bet');
    baseAllIns += Number(base.type === 'bet');
    guardedAllIns += Number(reference.type === 'bet');
    baseAllInsKept += Number(base.type === 'bet' && reference.type === 'bet');
    baseBits.push(actionBit(base));
    guardedBits.push(actionBit(reference));
    productionBits.push(actionBit(production));
    unguardedShoves += Number(unguarded.type === 'bet' && unguarded.to === 100);
    guardedShoves += Number(production.type === 'bet' && production.to === 100);
    preventedColdShoves += Number(
      trace?.proposal.type === 'bet' && trace.proposal.to === 100 &&
      production.type !== 'bet' && base.type !== 'bet',
    );
  }
  perBoardCounts.push({
    block: caseRow.block,
    index: caseRow.index,
    unguardedShoves,
    guardedShoves,
    trials: 16,
  });
}

const baseActionBitsSha256 = sha256(baseBits.join(''));
const historicalGuardActionBitsSha256 = sha256(guardedBits.join(''));
const productionActionBitsSha256 = sha256(productionBits.join(''));
const combinedBitsSha256 = sha256(`${baseBits.join('')}\n${guardedBits.join('')}`);
assert.equal(fixtureBytes.length, sourceManifest.fixtureBytes);
assert.equal(sha256(fixtureBytes), fingerprintFixture.caseFixtureSha256);
assert.equal(sha256(fixtureBytes), sourceManifest.fixtureSha256);
assert.equal(decisions, fingerprintFixture.decisions);
assert.equal(baseAllIns, fingerprintFixture.baseAllIns);
assert.equal(guardedAllIns, fingerprintFixture.guardedAllIns);
assert.equal(baseAllInsKept, fingerprintFixture.baseAllInsKept);
assert.equal(preventedColdShoves, fingerprintFixture.coldAllInOverridesPrevented);
assert.equal(baseActionBitsSha256, fingerprintFixture.baseActionBitsSha256);
assert.equal(historicalGuardActionBitsSha256, fingerprintFixture.historicalGuardActionBitsSha256);
assert.equal(combinedBitsSha256, fingerprintFixture.combinedBaseAndGuardBitsSha256);
assert.equal(productionActionBitsSha256, fingerprintFixture.historicalGuardActionBitsSha256);
assert.equal(decisions, 4_096);
assert.equal(actionMismatches, 0);
assert.equal(perBoardCounts.length, 256);
assert.equal(perBoardCounts.reduce((sum, row) => sum + row.trials, 0), 4_096);
assert.equal(perBoardCounts.reduce((sum, row) => sum + row.guardedShoves, 0), guardedAllIns);
if (boardCountsPath !== undefined) {
  mkdirSync(dirname(boardCountsPath), { recursive: true });
  writeFileSync(boardCountsPath, `${JSON.stringify(perBoardCounts, null, 2)}\n`, 'utf8');
}
const productionAgentSha256 = sha256(readFileSync(resolve(repoRoot, 'src/game/r9/agent.ts')));
const licensedGuardSha256 = sha256(readFileSync(resolve(repoRoot, 'src/game/r9/guard.ts')));
const macroR3LearnerSha256 = sha256(readFileSync(resolve(repoRoot, 'src/game/r9/macro-r3/learner.ts')));
console.log(JSON.stringify({
  protocol: 'r9-historical-synthetic-river-decision-bitset-replay-v1',
  caseSource: 'scripts/r9-study/river-cases.mts and scripts/r9-study/fixtures/river-cases-v1.jsonl',
  fixtureSha256: sha256(fixtureBytes),
  caseGeneratorSha256: sourceManifest.generatorSha256,
  historicalGuardSourceSha256: fingerprintFixture.historicalGuardSourceSha256,
  productionAgentSha256,
  licensedGuardSha256,
  macroR3LearnerSha256,
  caseCount: cases.length,
  trialsPerCase: 16,
  decisions,
  comparison: 'createR9Agent output versus the directly callable owner-licensed guard on the same view, base action and original deterministic variate',
  decisionMismatchCount: actionMismatches,
  baseAllIns,
  guardedAllIns,
  baseAllInsKept,
  baseActionCounts: { check: baseActionsCheck, bet: baseActionsBet },
  selectedActionCounts: { check: selectedChecks, bet: selectedBets },
  coldGuardInterventions: preventedColdShoves,
  bitsetFingerprints: {
    baseActionBitsSha256,
    historicalGuardActionBitsSha256,
    productionActionBitsSha256,
    combinedBaseAndGuardBitsSha256: combinedBitsSha256,
  },
  randomSeedRule: 'key=(imul(seed,0x6c8e9cf5)^imul(k+1,0x297a2d39)^imul(r+1,0x45d9f3b))>>>0; base uses createRng(key), and R9 selection receives createRng((key^0x5bd1e995)>>>0)()',
  hiddenOpponentCardsIncludedInFixture: false,
  historicalTrialKeysOrRawTracesImported: false,
  originalActionClassesMatchedByHash: true,
}, null, 2));
