/**
 * Adaptation evidence for the Play Table agents, plus two smaller checks of the twin cloner.
 *
 *   pnpm adaptation-benchmark               full run, writes the report
 *   pnpm adaptation-benchmark --calibrate   only the calibration of the read priors (see adaptive.ts)
 *   pnpm adaptation-benchmark --out <path>  also writes the report to <path> (default docs/benchmarks/adaptation-run.json)
 *
 * Protocol for the adaptation arena, fixed before the first run on this code:
 * - Table: one hero profile against five agents with the Balanced profile, 100 big blinds each, blinds 5/10,
 *   button moving every hand. Arm A: agents static. Arm B: agents adapt online (the app's Adaptive switch).
 * - Pairing: each hand's deck is shuffled from its own stream (seed, hand), identical in both arms. Hero and agent
 *   decisions draw from separate streams re-seeded at every hand from (seed, hand, role), so the two arms see the
 *   same cards and the same random draws until a decision differs.
 * - 10 seeds per hero (7001-7010), 3,000 hands per seed and arm. Result: the agents' combined win in chips per
 *   100 hands (10 chips = 1 big blind). Gain = adaptive minus static, paired per seed; 95% interval
 *   t(9) over the 10 seed gains.
 * - Heroes used while the adaptation rules were written (in-sample): Fit-or-Fold, Rock, Calling Station,
 *   Hyper-Bluffer, Balanced (control: should get no read and no gain).
 * - Held-out heroes, never used for tuning: Weekend Regular, Nervous Beginner, Loose-Aggressive Regular, Style
 *   Switcher (Nervous Beginner for half of each seed, then Weekend Regular).
 * - The read priors in adaptive.ts come from a separate calibration run (Balanced hero, seeds 9001-9005), and the
 *   evidence rule from 20 further calibration sessions (seeds 9101-9120), both printed by --calibrate; evaluation
 *   seeds never overlap them.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { cloneOpponentsFromPokerStars, cloneOpponentsFromRecords, SAMPLE_POKERSTARS_PACKS } from '../src/analysis/opponents';
import { createRng, fullDeck, shuffle, type Card, type Rng } from '../src/core/cards';
import { seedFrom } from '../src/coach/facts';
import {
  adaptProfileToHero,
  createHeroTendencies,
  createStyleAgent,
  EVIDENCE_RULE,
  isClearTendency,
  READ_PRIORS,
  summarizeAdaptation,
  updateHeroTendencies,
  type EvidenceRule,
  type HeroTendencies,
} from '../src/game/adaptive';
import { BOTS, decide, styleBot, type Bot, type StyleProfile } from '../src/game/bots';
import { Hand } from '../src/game/engine';
import { recordHand, type HandRecord } from '../src/game/record';

const REPO_COPY = 'docs/benchmarks/adaptation.json';
/** Second copy of the report: `--out <path>` overrides it; by default it sits in the repo next to the first. */
function outputPath(): string {
  const flag = process.argv.indexOf('--out');
  const given = flag >= 0 ? process.argv[flag + 1] : undefined;
  return given !== undefined && !given.startsWith('--') ? given : 'docs/benchmarks/adaptation-run.json';
}
const OUTPUT = outputPath();
const STACK = 1000;
const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const SEEDS = [7001, 7002, 7003, 7004, 7005, 7006, 7007, 7008, 7009, 7010];
const HANDS_PER_SEED = 3000;
const CALIBRATION_SEEDS = [9001, 9002, 9003, 9004, 9005];
const CALIBRATION_HANDS = 4000;
/** Seeds for measuring the spread of a sound player's rates and the false-read rate of the evidence rule. */
const GATE_SEEDS = Array.from(Array(20).keys(), (index) => 9101 + index);
const T_975_DF9 = 2.262;
const AGENTS = 5;

const streamFor = (...parts: (string | number)[]): Rng => createRng(seedFrom(parts.join(':')));

function deckFor(seed: number, hand: number): Card[] {
  return shuffle(fullDeck(), streamFor(seed, hand, 'deck'));
}

interface HeroSpec {
  name: string;
  group: 'tuned' | 'heldOut';
  /** Profile for each hand index; a fixed profile ignores the index. */
  profileAt: (hand: number) => StyleProfile;
}

const fixed = (profile: StyleProfile): ((hand: number) => StyleProfile) => () => profile;

const FIT_OR_FOLD: StyleProfile = {
  enter: { early: 6, middle: 5, late: 4 },
  raiseEntry: 0.4,
  callRaise: 7,
  reraise: 14,
  callReraise: 14,
  valueThreshold: 0.8,
  raiseThreshold: 0.95,
  callMargin: 0.34,
  bluff: 0.02,
  betSize: 0.55,
};
const HYPER_BLUFFER: StyleProfile = {
  enter: { early: 4, middle: 3, late: 2 },
  raiseEntry: 0.95,
  callRaise: 5,
  reraise: 8,
  callReraise: 9,
  valueThreshold: 0.5,
  raiseThreshold: 0.72,
  callMargin: 0.02,
  bluff: 0.55,
  betSize: 0.9,
};
/** Held out: plays a lot of hands, raises little, calls bets too often, rarely bluffs. */
const WEEKEND_REGULAR: StyleProfile = {
  enter: { early: 6, middle: 5, late: 4 },
  raiseEntry: 0.45,
  callRaise: 6,
  reraise: 13,
  callReraise: 13,
  valueThreshold: 0.72,
  raiseThreshold: 0.9,
  callMargin: 0.02,
  bluff: 0.06,
  betSize: 0.6,
};
/** Held out: plays few hands and gives up easily after the flop. */
const NERVOUS_BEGINNER: StyleProfile = {
  enter: { early: 8, middle: 8, late: 7 },
  raiseEntry: 0.5,
  callRaise: 9,
  reraise: 15,
  callReraise: 15,
  valueThreshold: 0.82,
  raiseThreshold: 0.94,
  callMargin: 0.2,
  bluff: 0.03,
  betSize: 0.5,
};
/** Held out: plays many hands aggressively and bluffs often, but not wildly. */
const LOOSE_AGGRESSIVE: StyleProfile = {
  enter: { early: 6, middle: 5, late: 4 },
  raiseEntry: 0.9,
  callRaise: 7,
  reraise: 11,
  callReraise: 12,
  valueThreshold: 0.64,
  raiseThreshold: 0.86,
  callMargin: 0.1,
  bluff: 0.2,
  betSize: 0.7,
};

function heroes(): HeroSpec[] {
  return [
    { name: 'Fit-or-Fold', group: 'tuned', profileAt: fixed(FIT_OR_FOLD) },
    { name: 'Rock', group: 'tuned', profileAt: fixed(BOTS.rock.profile) },
    { name: 'Calling Station', group: 'tuned', profileAt: fixed(BOTS.station.profile) },
    { name: 'Hyper-Bluffer', group: 'tuned', profileAt: fixed(HYPER_BLUFFER) },
    { name: 'Balanced (control)', group: 'tuned', profileAt: fixed(BOTS.solid.profile) },
    { name: 'Weekend Regular', group: 'heldOut', profileAt: fixed(WEEKEND_REGULAR) },
    { name: 'Nervous Beginner', group: 'heldOut', profileAt: fixed(NERVOUS_BEGINNER) },
    { name: 'Loose-Aggressive Regular', group: 'heldOut', profileAt: fixed(LOOSE_AGGRESSIVE) },
    {
      name: 'Style Switcher',
      group: 'heldOut',
      profileAt: (hand) => (hand < HANDS_PER_SEED / 2 ? NERVOUS_BEGINNER : WEEKEND_REGULAR),
    },
  ];
}

interface ArmResult {
  agentWins: number[];
  tendencies: HeroTendencies;
  /** The player's counts after every hand. */
  history: HeroTendencies[];
}

/** One arm: hero in seat 0, five Balanced agents, adaptive or static. */
function playArm(hero: HeroSpec, seed: number, hands: number, adaptive: boolean): ArmResult {
  let tendencies = createHeroTendencies();
  const agentWins: number[] = [];
  const history: HeroTendencies[] = [];
  for (let index = 0; index < hands; index += 1) {
    const heroBot = styleBot(hero.profileAt(index), 'solid');
    const heroRng = streamFor(seed, index, 'hero');
    const agentRng = streamFor(seed, index, 'agents');
    const hand = new Hand({
      seats: [{ name: 'Hero', stack: STACK }, ...Array.from(Array(AGENTS).keys(), (agent) => ({ name: `Agent ${String(agent + 1)}`, stack: STACK }))],
      button: index % (AGENTS + 1),
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
      rng: agentRng,
      deck: deckFor(seed, index),
    });
    while (!hand.finished) {
      const view = hand.view();
      if (view.seat === 0) {
        hand.act(decide(heroBot, view, heroRng));
        continue;
      }
      const heroSeat = hand.seats[0];
      const profile =
        adaptive && heroSeat !== undefined
          ? adaptProfileToHero(BOTS.solid.profile, tendencies, {
              heroInPot: !heroSeat.folded,
              street: view.street,
              canCheck: view.legal.canCheck,
              opponents: view.opponents,
              situation: view.situation,
              heroInBlinds: heroSeat.position === 'sb' || heroSeat.position === 'bb',
            }).effective
          : BOTS.solid.profile;
      hand.act(decide(createStyleAgent(profile), view, agentRng));
    }
    const record = recordHand(hand, 0, `bench-${String(seed)}-${String(index)}`, index);
    agentWins.push(-record.heroNet);
    // The read is tracked in both arms, so the static arm also reports what it would have read.
    tendencies = updateHeroTendencies(tendencies, record);
    history.push(tendencies);
  }
  return { agentWins, tendencies, history };
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
function sampleSd(values: readonly number[]): number {
  const average = mean(values);
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / Math.max(1, values.length - 1));
}
const per100 = (values: readonly number[]): number => mean(values) * 100;
const round1 = (value: number): number => Number(value.toFixed(1));

function seedInterval(values: readonly number[]): { mean: number; ci95: [number, number] } {
  const average = mean(values);
  const half = (T_975_DF9 * sampleSd(values)) / Math.sqrt(values.length);
  return { mean: round1(average), ci95: [round1(average - half), round1(average + half)] };
}

function rates(tendencies: HeroTendencies): { foldPost: number; foldPre: number; aggPost: number; observations: number } {
  return {
    foldPost: tendencies.heroFoldPost / Math.max(1, tendencies.heroFaceBetPost),
    foldPre: tendencies.heroFoldPre / Math.max(1, tendencies.heroFaceRaisePre),
    aggPost: tendencies.heroBetRaisePost / Math.max(1, tendencies.heroActPost),
    observations: tendencies.heroFaceBetPost + tendencies.heroFaceRaisePre + tendencies.heroActPost,
  };
}

function calibrate(): { foldPost: number; foldPre: number; aggPost: number } {
  const total = createHeroTendencies();
  for (const seed of CALIBRATION_SEEDS) {
    const { tendencies } = playArm({ name: 'Balanced', group: 'tuned', profileAt: fixed(BOTS.solid.profile) }, seed, CALIBRATION_HANDS, false);
    total.heroFoldPost += tendencies.heroFoldPost;
    total.heroFaceBetPost += tendencies.heroFaceBetPost;
    total.heroFoldPre += tendencies.heroFoldPre;
    total.heroFaceRaisePre += tendencies.heroFaceRaisePre;
    total.heroBetRaisePost += tendencies.heroBetRaisePost;
    total.heroActPost += tendencies.heroActPost;
    total.handsTracked += tendencies.handsTracked;
  }
  const measured = rates(total);
  console.log(
    `Calibration, Balanced hero vs five static Balanced agents, ${String(CALIBRATION_SEEDS.length)} x ${String(CALIBRATION_HANDS)} hands:`,
    { foldAfterFlop: measured.foldPost.toFixed(3), foldBeforeFlop: measured.foldPre.toFixed(3), betOrRaiseAfterFlop: measured.aggPost.toFixed(3) },
  );
  calibrateGate();
  return measured;
}

type Dimension = { name: string; prior: number; times: (t: HeroTendencies) => number; chances: (t: HeroTendencies) => number };
const DIMENSIONS: readonly Dimension[] = [
  { name: 'foldAfterFlop', prior: READ_PRIORS.foldPost, times: (t) => t.heroFoldPost, chances: (t) => t.heroFaceBetPost },
  { name: 'foldBeforeFlop', prior: READ_PRIORS.foldPre, times: (t) => t.heroFoldPre, chances: (t) => t.heroFaceRaisePre },
  { name: 'betAfterFlop', prior: READ_PRIORS.aggPost, times: (t) => t.heroBetRaisePost, chances: (t) => t.heroActPost },
];

const anyClear = (tendencies: HeroTendencies, rule: EvidenceRule): boolean =>
  DIMENSIONS.some((dimension) => isClearTendency(dimension.times(tendencies), dimension.chances(tendencies), dimension.prior, rule));

/**
 * A sound player should almost never get a read. Measures how much wider its rates spread across sessions than
 * coin-flip noise (the design effect), then the false-read rate of candidate rules, at the end of a session and
 * as the share of hands during which a read is on screen.
 */
function calibrateGate(): void {
  const sessions = GATE_SEEDS.map(
    (seed) => playArm({ name: 'Balanced', group: 'tuned', profileAt: fixed(BOTS.solid.profile) }, seed, HANDS_PER_SEED, false).history,
  );
  const designEffects = DIMENSIONS.map((dimension) => {
    const finals = sessions.flatMap((history) => history.at(-1) ?? []);
    const observed = finals.map((t) => dimension.times(t) / Math.max(1, dimension.chances(t)));
    const noise = mean(finals.map((t) => (dimension.prior * (1 - dimension.prior)) / Math.max(1, dimension.chances(t))));
    return { dimension: dimension.name, meanRate: mean(observed).toFixed(3), designEffect: Number((sampleSd(observed) ** 2 / noise).toFixed(2)) };
  });
  console.log(`\nSpread of a Balanced player's rates over ${String(GATE_SEEDS.length)} sessions of ${String(HANDS_PER_SEED)} hands:`);
  console.table(designEffects);
  const rows: Record<string, unknown>[] = [];
  for (const designEffect of [1, 1.5, 2, 2.5, 3]) {
    for (const z of [2, 2.5, 3]) {
      const rule: EvidenceRule = { ...EVIDENCE_RULE, designEffect, z };
      const endFalse = sessions.filter((history) => {
        const last = history.at(-1);
        return last !== undefined && anyClear(last, rule);
      }).length;
      const handsWithRead = sessions.reduce((sum, history) => sum + history.filter((t) => anyClear(t, rule)).length, 0);
      rows.push({
        designEffect,
        z,
        falseReadAtEnd: `${String(endFalse)} of ${String(sessions.length)}`,
        shareOfHandsWithFalseRead: (handsWithRead / (sessions.length * HANDS_PER_SEED)).toFixed(3),
      });
    }
  }
  console.log('False reads of a Balanced player under candidate rules:');
  console.table(rows);
}

function runArena(hero: HeroSpec): Record<string, unknown> {
  const staticPer100: number[] = [];
  const adaptivePer100: number[] = [];
  const gains: number[] = [];
  const tags = new Map<string, number>();
  const staticTags = new Map<string, number>();
  for (const seed of SEEDS) {
    const still = playArm(hero, seed, HANDS_PER_SEED, false);
    const moving = playArm(hero, seed, HANDS_PER_SEED, true);
    staticPer100.push(per100(still.agentWins));
    adaptivePer100.push(per100(moving.agentWins));
    gains.push(per100(moving.agentWins.map((win, index) => win - (still.agentWins[index] ?? 0))));
    const tag = summarizeAdaptation(moving.tendencies, true).tag ?? 'no read';
    tags.set(tag, (tags.get(tag) ?? 0) + 1);
    // What the same rules would read with the agents standing still: tells a self-feeding read from a wrong prior.
    const staticTag = summarizeAdaptation(still.tendencies, true).tag ?? 'no read';
    staticTags.set(staticTag, (staticTags.get(staticTag) ?? 0) + 1);
  }
  const gain = seedInterval(gains);
  return {
    hero: hero.name,
    group: hero.group,
    staticAgentsChipsPer100: seedInterval(staticPer100),
    adaptiveAgentsChipsPer100: seedInterval(adaptivePer100),
    adaptiveGainChipsPer100: gain,
    gainExcludesZero: gain.ci95[0] > 0 || gain.ci95[1] < 0,
    finalReadBySeed: Object.fromEntries(tags),
    staticReadBySeed: Object.fromEntries(staticTags),
  };
}

/** Agents cloning agents: proves the cloner inverts its own model, nothing about people. */
function selfConsistency(source: StyleProfile, name: string, seed: number): Record<string, unknown> {
  const play = (bot: Bot, label: string, offset: number, hands: number): HandRecord[] =>
    Array.from(Array(hands).keys(), (index) => {
      const rng = streamFor(seed, offset, index, 'decisions');
      const table: { name: string; bot: Bot }[] = [
        { name: 'Hero', bot: BOTS.solid },
        { name: label, bot },
        { name: 'Other 1', bot: BOTS.station },
        { name: 'Other 2', bot: BOTS.rock },
        { name: 'Other 3', bot: BOTS.maniac },
        { name: 'Other 4', bot: BOTS.solid },
      ];
      const hand = new Hand({
        seats: table.map((seat) => ({ name: seat.name, stack: STACK })),
        button: index % table.length,
        smallBlind: SMALL_BLIND,
        bigBlind: BIG_BLIND,
        rng,
        deck: deckFor(seed + offset, index),
      });
      while (!hand.finished) {
        const view = hand.view();
        const seat = table[view.seat];
        if (seat === undefined) throw new Error('Seat outside the table');
        hand.act(decide(seat.bot, view, rng));
      }
      return recordHand(hand, 0, `self-${String(index)}`, index);
    });
  const cloned = cloneOpponentsFromRecords(play(styleBot(source, 'solid'), name, 0, 400), { createdAt: 0 }).find((entry) => entry.name === name);
  if (cloned === undefined) throw new Error(`Could not clone ${name}`);
  const replayed = cloneOpponentsFromRecords(play(createStyleAgent(cloned.profile), `${name} twin`, 1, 2000), { createdAt: 0 }).find(
    (entry) => entry.name === `${name} twin`,
  );
  if (replayed === undefined) throw new Error(`Could not re-measure ${name}`);
  return { source: name, detectedStyle: cloned.styleLabel, sourceStats: cloned.stats, twinStats: replayed.stats };
}

function gitStamp(): { commit: string; dirty: boolean } {
  try {
    return {
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
      dirty: execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim() !== '',
    };
  } catch {
    return { commit: 'unknown', dirty: true };
  }
}

function main(): void {
  if (process.argv.includes('--calibrate')) {
    calibrate();
    return;
  }
  const started = Date.now();
  console.log('Synthetic demo packs (made-up players): a parsing smoke test, not evidence about real people');
  const demoPacks = SAMPLE_POKERSTARS_PACKS.map((pack) => {
    const result = cloneOpponentsFromPokerStars(pack.text, { source: 'sample_pack', createdAt: 0 });
    return { pack: pack.title, parsedHands: result.records.length, skippedHands: result.skippedCount, players: result.profiles.length };
  });
  console.table(demoPacks);

  console.log('\nCloner self-consistency (agents cloning agents; synthetic by design)');
  const consistency = [
    selfConsistency(BOTS.station.profile, 'Loose Caller', 1001),
    selfConsistency(BOTS.rock.profile, 'Cautious', 2002),
    selfConsistency(BOTS.maniac.profile, 'Aggressive', 3003),
    selfConsistency(BOTS.solid.profile, 'Balanced', 4004),
  ];

  console.log(`\nAdaptation arena: ${String(SEEDS.length)} seeds x ${String(HANDS_PER_SEED)} hands per arm, chips per 100 hands (10 chips = 1 big blind)`);
  const arena = heroes().map((hero) => {
    const row = runArena(hero);
    const gain = row.adaptiveGainChipsPer100 as { mean: number; ci95: [number, number] };
    console.log(`${hero.name.padEnd(42)} ${hero.group.padEnd(8)} gain ${String(gain.mean).padStart(7)} [${String(gain.ci95[0])}, ${String(gain.ci95[1])}]  reads ${JSON.stringify(row.finalReadBySeed)} static ${JSON.stringify(row.staticReadBySeed)}`);
    return row;
  });

  const report = {
    benchmark: 'Poker Lab adaptation arena and cloner self-consistency',
    generatedAt: new Date().toISOString(),
    git: gitStamp(),
    protocol: {
      seeds: SEEDS,
      handsPerSeedAndArm: HANDS_PER_SEED,
      unit: 'agents combined win, chips per 100 hands; 10 chips = 1 big blind',
      pairing: 'same deck per (seed, hand) in both arms; hero and agent draws re-seeded per hand',
      interval: '95% t interval over the 10 per-seed values',
      calibration: { seeds: CALIBRATION_SEEDS, hands: CALIBRATION_HANDS },
    },
    demoPacks,
    clonerSelfConsistency: consistency,
    adaptationArena: arena,
    runtimeSeconds: Math.round((Date.now() - started) / 1000),
  };
  const text = `${JSON.stringify(report, null, 2)}\n`;
  for (const path of [OUTPUT, REPO_COPY]) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  console.log(`\nSaved ${OUTPUT} and ${REPO_COPY}`);
}

main();
