import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRng } from './test-rng';
import { decideHonestPlayer, estimatePyPokerEngineWinRate, evaluatePyPokerEngine, mapHonestAction } from './port';

interface EvalCase { hole: number[]; board: number[]; score: number }
interface MonteCarloPlan { runout: number[]; opponents: number[][] }
interface MonteCarloCase { hole: number[]; board: number[]; wins: number; samples: number; plans: MonteCarloPlan[] }
interface Fixture {
  upstream: string;
  commit: string;
  directed: EvalCase[];
  randomEvaluatorCases: EvalCase[];
  monteCarloCases: MonteCarloCase[];
}

const fixturePath: URL | string = process.env.POKER_LAB_HONEST_FIXTURE
  ? resolve(process.env.POKER_LAB_HONEST_FIXTURE)
  : new URL('./compat-fixtures.json', import.meta.url);
const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as Fixture;
if (fixture.upstream !== 'ishikota/PyPokerEngine' || fixture.commit !== 'a52a048a15da276005eca4acae96fb6eeb4dc034') {
  throw new Error('Compatibility fixture source does not match the pinned upstream release');
}
let evaluatorChecks = 0;
for (const item of [...fixture.directed, ...fixture.randomEvaluatorCases]) {
  if (new Set([...item.hole, ...item.board]).size !== item.hole.length + item.board.length) throw new Error('Evaluator fixture contains duplicate cards');
  const score = evaluatePyPokerEngine(item.hole, item.board);
  if (score !== item.score) throw new Error(`Evaluator mismatch at fixture ${evaluatorChecks}: ${score} !== ${item.score}`);
  evaluatorChecks += 1;
}

let monteCarloChecks = 0;
for (const item of fixture.monteCarloCases) {
  let wins = 0;
  for (const plan of item.plans) {
    const board = [...item.board, ...plan.runout];
    const known = [...item.hole, ...board, ...plan.opponents.flat()];
    if (new Set(known).size !== known.length) throw new Error('Monte Carlo fixture contains overlapping cards');
    const hero = evaluatePyPokerEngine(item.hole, board);
    const bestOpponent = Math.max(...plan.opponents.map((opponent) => evaluatePyPokerEngine(opponent, board)));
    if (hero >= bestOpponent) wins += 1;
  }
  if (wins !== item.wins || item.plans.length !== item.samples) throw new Error('Official Monte Carlo outcome did not reproduce exactly');
  monteCarloChecks += item.plans.length;
}

for (const boardCount of [0, 3, 4, 5]) {
  const hole = [0, 51];
  const board = [1, 12, 23, 34, 45].slice(0, boardCount);
  const rate = estimatePyPokerEngineWinRate(hole, board, createRng(0x50555040 + boardCount), 1000);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) throw new Error('Port estimator returned an invalid probability');
}
if (mapHonestAction(1 / 6, true).type !== 'check') throw new Error('A zero-price CALL must map to check');
if (mapHonestAction(1 / 6, false).type !== 'call') throw new Error('The tutorial threshold must call');
if (mapHonestAction(0.16, false).type !== 'fold') throw new Error('Below-threshold action must fold');
const appShape = { hole: [0, 51] as const, board: [1, 12, 23] as const, legal: { canCheck: false } };
const action = decideHonestPlayer(appShape, createRng(0x50555050), 1000);
if (action.type !== 'fold' && action.type !== 'call' && action.type !== 'check') throw new Error('Adapter returned an unsupported action');

const sizeBytes = statSync(fixturePath).size;
process.stdout.write(`PASS: ${evaluatorChecks} exact evaluator scores; ${monteCarloChecks} official Monte Carlo outcomes; 1000-sample estimator and fold/call/check mapping. Fixture size: ${sizeBytes} bytes.\n`);
