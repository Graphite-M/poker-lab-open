import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRng, fullDeck, shuffle, type Rng } from '../../src/core/cards';
import { BOTS, decide } from '../../src/game/bots';
import { Hand, type DecisionView, type LoggedAction, type PlayerAction } from '../../src/game/engine';
import { createGuardedLearner } from '../../src/game/r9/guard';
import { createLearner } from '../../src/game/r9/macro-r3/learner';

const PROTOCOL_ID = 'r9-open-table-from-shuffle-v1';
const BLOCK_SEEDS = Array.from({ length: 24 }, (_, index) => 68_142_001 + index);
const SMOKE_SEED = 68_142_999;
const HANDS_PER_BLOCK = 2_200;
const SMOKE_HANDS = 2;
const SEAT_COUNT = 6;
const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const STARTING_STACK = 1_000;
const MAX_ACTIONS_PER_HAND = 400;
const T_975_DF_23 = 2.0686576104190406;
const STYLES = [BOTS.rock, BOTS.station, BOTS.maniac, BOTS.solid] as const;
type Style = (typeof STYLES)[number];

interface CliOptions {
  out: string;
  summary: string;
  smoke: boolean;
}

interface OffGuardTracker {
  observedRiverResponses: number;
  wouldIntervene: number;
  pending: { to: number } | null;
}

interface ArmResult {
  r9NetChips: number;
  targetNetChips: number;
  zeroSumHands: number;
  interventions: number;
}

interface PairRecord {
  protocol: string;
  style: string;
  blockSeed: number;
  handIndex: number;
  button: number;
  deckSha256: string;
  guardedR9NetChips: number;
  unguardedR9NetChips: number;
  guardedTargetNetChips: number;
  unguardedTargetNetChips: number;
  guardedOverrides: number;
  unguardedWouldOverride: number;
  zeroSumVerified: true;
  identicalDeckVerified: true;
}

function parseCli(args: readonly string[]): CliOptions {
  let out: string | undefined;
  let summary: string | undefined;
  let smoke = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--smoke') {
      smoke = true;
      continue;
    }
    if (arg === '--out' || arg === '--summary') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a file path`);
      if (arg === '--out') out = value;
      else summary = value;
      index += 1;
      continue;
    }
    if (arg === '--help') {
      process.stdout.write([
        'R9 Open Table replay from shuffle',
        '',
        'Required: --out <raw.jsonl> --summary <summary.json>',
        'Optional: --smoke (8 pairs, seed 68142999, excluded from the frozen score)',
        'Full run: 4 public styles × 24 blocks × 2200 paired hands = 211200 pairs / 422400 games.',
        'Both output paths are created exclusively; existing files are never overwritten.',
        '',
      ].join('\n'));
      process.exit(0);
    }
    throw new Error(`Unknown option: ${arg}`);
  }
  if (out === undefined || summary === undefined) throw new Error('Use --out <raw.jsonl> and --summary <summary.json>');
  if (resolve(out) === resolve(summary)) throw new Error('Raw output and summary must use different paths');
  return { out: resolve(out), summary: resolve(summary), smoke };
}

function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function keyedSeed(
  blockSeed: number,
  style: Style['id'],
  handIndex: number,
  seat: number,
  decisionIndex: number,
  stream: string,
): number {
  return fnv1a(`${PROTOCOL_ID}:${blockSeed}:${style}:${handIndex}:${seat}:${decisionIndex}:${stream}`);
}

function stream(blockSeed: number, style: Style['id'], hand: number, seat: number, decision: number, label: string): Rng {
  return createRng(keyedSeed(blockSeed, style, hand, seat, decision, label));
}

function deckFor(blockSeed: number, style: Style['id'], handIndex: number) {
  return shuffle(fullDeck(), stream(blockSeed, style, handIndex, -1, 0, 'deck'));
}

function deckDigest(deck: readonly number[]): string {
  return createHash('sha256').update(Uint8Array.from(deck)).digest('hex');
}

function nextHeadsUpOpponent(hand: Hand, actorSeat: number): number | null {
  const liveSeats = hand.seats.flatMap((seat, index) => seat.folded ? [] : [index]);
  return liveSeats.length === 2 && liveSeats.includes(actorSeat)
    ? liveSeats.find((seat) => seat !== actorSeat) ?? null
    : null;
}

function sameAction(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function isColdRiverSpot(
  view: ReturnType<Hand['view']>,
  targetSeat: number,
  nextSeat: number | null,
): boolean {
  return view.street === 'river' && view.opponents === 1 && nextSeat === targetSeat &&
    view.currentBet === 0 && view.legal.canCheck && view.legal.canRaise;
}

function responseToPendingBet(
  actions: readonly LoggedAction[],
  actor: number,
  target: number,
  pending: { to: number } | null,
): boolean {
  if (pending === null) return false;
  const index = actions.findIndex((action) => action.street === 'river' && action.seat === actor &&
    action.type === 'bet' && action.to === pending.to);
  const answer = actions[index + 1];
  return index >= 0 && answer?.street === 'river' && answer.seat === target &&
    (answer.type === 'call' || answer.type === 'fold' || answer.type === 'raise');
}

interface ArmLearner {
  choose(view: DecisionView, targetSeat: number, nextSeat: number | null, base: PlayerAction, random: number): PlayerAction;
  finish(actions: readonly LoggedAction[], handIndex: number, actor: number, target: number): void;
  interventionCount(): number;
}

function createArmLearner(guarded: boolean): ArmLearner {
  if (guarded) {
    const learner = createGuardedLearner();
    return {
      choose: (view, target, next, base, random) => learner.choose(view, target, next, base, random),
      finish: (actions, handIndex, actor, target) => learner.finish(actions, handIndex, actor, target, SEAT_COUNT),
      interventionCount: () => {
        const count = learner.readStats().coldShovesPrevented;
        return typeof count === 'number' ? count : 0;
      },
    };
  }

  const learner = createLearner('r3');
  const tracker: OffGuardTracker = { observedRiverResponses: 0, wouldIntervene: 0, pending: null };
  return {
    choose(view, target, next, base, random) {
      const selected = learner.choose(view, target, next, base, random);
      const cold = isColdRiverSpot(view, target, next);
      const changing = !sameAction(base, selected);
      const allIn = selected.type === 'bet' && selected.to === view.streetBet + view.stack;
      if (cold && tracker.observedRiverResponses === 0 && changing && allIn) tracker.wouldIntervene += 1;
      if (cold && selected.type === 'bet' && selected.to !== undefined) tracker.pending = { to: selected.to };
      return selected;
    },
    finish(actions, handIndex, actor, target) {
      if (responseToPendingBet(actions, actor, target, tracker.pending)) tracker.observedRiverResponses += 1;
      tracker.pending = null;
      learner.finish(actions, handIndex, actor, target, SEAT_COUNT);
    },
    interventionCount: () => tracker.wouldIntervene,
  };
}

interface OpenTableArm {
  playHand(handIndex: number, deck: readonly number[]): ArmResult;
}

function createArm(style: Style, blockSeed: number, guarded: boolean): OpenTableArm {
  const learner = createArmLearner(guarded);
  return {
    playHand(handIndex, deck) {
      const interventionsBefore = learner.interventionCount();
      // Each hand is a new 100-BB cash-game hand, matching src/game/arena.ts.
      const hand = new Hand({
        seats: Array.from({ length: SEAT_COUNT }, (_, seat) => ({
          name: seat === 0 ? 'R9' : `${style.id} ${String(seat)}`,
          stack: STARTING_STACK,
        })),
        button: handIndex % SEAT_COUNT,
        smallBlind: SMALL_BLIND,
        bigBlind: BIG_BLIND,
        rng: stream(blockSeed, style.id, handIndex, -1, 0, 'engine'),
        deck: [...deck],
      });
      const decisions = Array(SEAT_COUNT).fill(0) as number[];
      let actionCount = 0;

      while (!hand.finished) {
        if (actionCount >= MAX_ACTIONS_PER_HAND) throw new Error(`Action bound exceeded for ${style.id}, seed ${blockSeed}, hand ${handIndex}`);
        const view = hand.view();
        const seat = view.seat;
        const decisionIndex = decisions[seat] ?? 0;
        decisions[seat] = decisionIndex + 1;
        const baseStyle = seat === 0 ? BOTS.solid : style;
        const base = decide(baseStyle, view, stream(blockSeed, style.id, handIndex, seat, decisionIndex, 'style-policy'));
        const selected = seat === 0
          ? learner.choose(
            view,
            1,
            nextHeadsUpOpponent(hand, seat),
            { ...base },
            stream(blockSeed, style.id, handIndex, seat, decisionIndex, 'r9-policy')(),
          )
          : base;
        hand.act(selected);
        actionCount += 1;
      }

      const actions = hand.log.map((action) => ({ ...action }));
      learner.finish(actions, handIndex, 0, 1);

      const net = hand.seats.map((_, seat) => hand.net(seat));
      const total = net.reduce((sum, amount) => sum + amount, 0);
      if (!net.every(Number.isFinite) || total !== 0) {
        throw new Error(`Chip conservation failed for ${style.id}, seed ${blockSeed}, hand ${handIndex}: sum=${String(total)}`);
      }
      const interventionsAfter = learner.interventionCount();
      return {
        r9NetChips: net[0] ?? 0,
        targetNetChips: net[1] ?? 0,
        zeroSumHands: 1,
        interventions: interventionsAfter - interventionsBefore,
      };
    },
  };
}

function sampleVariance(values: readonly number[]): number {
  if (values.length < 2) return Number.NaN;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  return values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
}

function summarizeStyle(
  style: Style,
  blockRows: Array<{ seed: number; guardedR9NetChips: number; unguardedR9NetChips: number; guardedOverrides: number; unguardedWouldOverride: number }>,
  handsPerBlock: number,
) {
  const scale = 100 / (BIG_BLIND * handsPerBlock);
  const deltas = blockRows.map((row) => (row.guardedR9NetChips - row.unguardedR9NetChips) * scale);
  const guardedMeans = blockRows.map((row) => row.guardedR9NetChips * scale);
  const unguardedMeans = blockRows.map((row) => row.unguardedR9NetChips * scale);
  const mean = deltas.reduce((sum, value) => sum + value, 0) / deltas.length;
  const halfWidth = blockRows.length === 24 ? T_975_DF_23 * Math.sqrt(sampleVariance(deltas) / deltas.length) : null;
  return {
    style: style.id,
    blocks: blockRows.length,
    handsPerBlock,
    pairedDeals: blockRows.length * handsPerBlock,
    guardedR9MeanBbPer100: guardedMeans.reduce((sum, value) => sum + value, 0) / guardedMeans.length,
    unguardedR9MeanBbPer100: unguardedMeans.reduce((sum, value) => sum + value, 0) / unguardedMeans.length,
    pairedGuardMinusNoGuardBbPer100: mean,
    ci95: halfWidth === null ? null : { low: mean - halfWidth, high: mean + halfWidth, method: 'two-sided Student-t across independent blocks, df=23' },
    guardOverrides: blockRows.reduce((sum, row) => sum + row.guardedOverrides, 0),
    noGuardWouldOverride: blockRows.reduce((sum, row) => sum + row.unguardedWouldOverride, 0),
    blockEffectsBbPer100: deltas.map((delta, index) => ({ seed: blockRows[index]?.seed, delta })),
  };
}

async function writeLine(output: ReturnType<typeof createWriteStream>, row: PairRecord): Promise<void> {
  if (!output.write(`${JSON.stringify(row)}\n`)) await once(output, 'drain');
}

async function closeOutput(output: ReturnType<typeof createWriteStream>): Promise<void> {
  const done = once(output, 'close');
  output.end();
  await done;
}

export async function run(options: CliOptions): Promise<void> {
  mkdirSync(dirname(options.out), { recursive: true });
  mkdirSync(dirname(options.summary), { recursive: true });
  if (existsSync(options.out)) throw new Error(`Refusing to overwrite raw output: ${options.out}`);
  if (existsSync(options.summary)) throw new Error(`Refusing to overwrite summary: ${options.summary}`);
  const output = createWriteStream(options.out, { flags: 'wx', encoding: 'utf8' });
  await once(output, 'open');
  const blockSeeds = options.smoke ? [SMOKE_SEED] : BLOCK_SEEDS;
  const handsPerBlock = options.smoke ? SMOKE_HANDS : HANDS_PER_BLOCK;
  const blockResults: Array<{
    style: Style;
    seed: number;
    guardedR9NetChips: number;
    unguardedR9NetChips: number;
    guardedTargetNetChips: number;
    unguardedTargetNetChips: number;
    guardedOverrides: number;
    unguardedWouldOverride: number;
  }> = [];
  let pairCount = 0;
  let gameCount = 0;

  for (const style of STYLES) {
    for (const blockSeed of blockSeeds) {
      let guardedR9NetChips = 0;
      let unguardedR9NetChips = 0;
      let guardedTargetNetChips = 0;
      let unguardedTargetNetChips = 0;
      let guardedOverrides = 0;
      let unguardedWouldOverride = 0;
      let zeroSumChecks = 0;
      const guardedArm = createArm(style, blockSeed, true);
      const unguardedArm = createArm(style, blockSeed, false);

      for (let handIndex = 0; handIndex < handsPerBlock; handIndex += 1) {
        const deck = deckFor(blockSeed, style.id, handIndex);
        assert.equal(deck.length, 52, 'a shuffled deck must contain 52 cards');
        assert.equal(new Set(deck).size, 52, 'a shuffled deck must contain every card exactly once');
        const guardedDeck = [...deck];
        const unguardedDeck = [...deck];
        assert.deepEqual(guardedDeck, unguardedDeck, 'paired arms must use the same ordered deck');
        const deckSha256 = deckDigest(deck);

        const guarded = guardedArm.playHand(handIndex, guardedDeck);
        const unguarded = unguardedArm.playHand(handIndex, unguardedDeck);
        guardedR9NetChips += guarded.r9NetChips;
        unguardedR9NetChips += unguarded.r9NetChips;
        guardedTargetNetChips += guarded.targetNetChips;
        unguardedTargetNetChips += unguarded.targetNetChips;
        guardedOverrides += guarded.interventions;
        unguardedWouldOverride += unguarded.interventions;
        zeroSumChecks += guarded.zeroSumHands + unguarded.zeroSumHands;
        pairCount += 1;
        gameCount += 2;

        await writeLine(output, {
          protocol: PROTOCOL_ID,
          style: style.id,
          blockSeed,
          handIndex,
          button: handIndex % SEAT_COUNT,
          deckSha256,
          guardedR9NetChips: guarded.r9NetChips,
          unguardedR9NetChips: unguarded.r9NetChips,
          guardedTargetNetChips: guarded.targetNetChips,
          unguardedTargetNetChips: unguarded.targetNetChips,
          guardedOverrides: guarded.interventions,
          unguardedWouldOverride: unguarded.interventions,
          zeroSumVerified: true,
          identicalDeckVerified: true,
        });
      }

      blockResults.push({ style, seed: blockSeed, guardedR9NetChips, unguardedR9NetChips, guardedTargetNetChips, unguardedTargetNetChips, guardedOverrides, unguardedWouldOverride });
      process.stderr.write(`Completed ${style.id} block ${String(blockResults.length)} / ${String(STYLES.length * blockSeeds.length)} (${String(pairCount)} paired deals)\n`);
      assert.equal(zeroSumChecks, handsPerBlock * 2, 'both arms must conserve chips for every hand');
    }
  }

  await closeOutput(output);
  const styles = STYLES.map((style) => summarizeStyle(
    style,
    blockResults.filter((row) => row.style.id === style.id),
    handsPerBlock,
  ));
  const scale = 100 / (BIG_BLIND * handsPerBlock);
  const generalBlockEffects = blockSeeds.map((seed) => {
    const styleRows = blockResults.filter((row) => row.seed === seed);
    assert.equal(styleRows.length, STYLES.length, 'each independent block must include all four frozen styles');
    const styleDeltas = styleRows.map((row) => (row.guardedR9NetChips - row.unguardedR9NetChips) * scale);
    return { seed, pairedDeltaBbPer100: styleDeltas.reduce((sum, delta) => sum + delta, 0) / STYLES.length };
  });
  const generalMean = generalBlockEffects.reduce((sum, row) => sum + row.pairedDeltaBbPer100, 0) / generalBlockEffects.length;
  const generalHalfWidth = generalBlockEffects.length === 24
    ? T_975_DF_23 * Math.sqrt(sampleVariance(generalBlockEffects.map((row) => row.pairedDeltaBbPer100)) / generalBlockEffects.length)
    : null;
  const summary = {
    protocol: PROTOCOL_ID,
    mode: options.smoke ? 'technical-smoke-excluded-from-score' : 'preregistered-full-run',
    table: { game: 'six-seat no-limit hold’em', seats: SEAT_COUNT, smallBlind: SMALL_BLIND, bigBlind: BIG_BLIND, startingStack: STARTING_STACK, stackResetEachHand: true },
    arms: ['R9 cold-river guard enabled', 'same Macro-R3 with only cold-river guard disabled'],
    topology: 'one focal R9 seat 0 with BOTS.solid base; seats 1–5 are copies of the selected frozen style; R9 models seat 1',
    styleIds: STYLES.map((style) => style.id),
    blockSeeds,
    handsPerBlock,
    pairedDeals: pairCount,
    games: gameCount,
    zeroSumHandsVerified: gameCount,
    matchedDeckOrderVerified: pairCount,
    randomStreams: 'FNV-1a keyed per block/style/hand/seat/decision/stream label; app Mulberry32 createRng; deck and each seat decision isolated',
    primaryOutcome: 'single focal seat-0 R9 agent net; paired difference guarded minus unguarded; normalized as BB/100',
    confidenceInterval: 'two-sided Student-t over independent seed blocks; fixed df=23 critical value 2.0686576104190406; smoke intervals are not inferential',
    styles,
    generalFourStyleMean: {
      pairedGuardMinusNoGuardBbPer100: generalMean,
      ci95: generalHalfWidth === null ? null : {
        low: generalMean - generalHalfWidth,
        high: generalMean + generalHalfWidth,
        method: 'within each of 24 independent seed blocks, equal-weight mean of the four style effects; two-sided Student-t, df=23',
      },
      blockEffects: generalBlockEffects,
    },
    blockResults: blockResults.map((row) => ({
      style: row.style.id,
      seed: row.seed,
      guardedR9BbPer100: row.guardedR9NetChips * scale,
      unguardedR9BbPer100: row.unguardedR9NetChips * scale,
      pairedR9DeltaBbPer100: (row.guardedR9NetChips - row.unguardedR9NetChips) * scale,
      guardedTargetBbPer100: row.guardedTargetNetChips * scale,
      unguardedTargetBbPer100: row.unguardedTargetNetChips * scale,
      guardedOverrides: row.guardedOverrides,
      unguardedWouldOverride: row.unguardedWouldOverride,
    })),
    outputJsonl: basename(options.out),
    warning: 'Synthetic public-style benchmark only; not human-player evidence and not a reproduction of archived hidden-style experiments.',
  };
  writeFileSync(options.summary, `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx', encoding: 'utf8' });
  process.stdout.write(`${JSON.stringify({ protocol: PROTOCOL_ID, pairedDeals: pairCount, games: gameCount, summary: basename(options.summary) }, null, 2)}\n`);
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(resolve(invokedPath)).href) {
  try {
    await run(parseCli(process.argv.slice(2)));
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
