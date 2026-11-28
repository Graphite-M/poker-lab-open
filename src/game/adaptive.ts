import { Ledger } from '../analysis/ledger';
import type { PreflopSituation } from '../core/schema';
import { BOTS, styleBot, type Bot, type StyleId, type StyleProfile } from './bots';
import type { Street } from './engine';
import type { HandRecord } from './record';

export interface HeroTendencies {
  heroFoldPost: number;
  heroFaceBetPost: number;
  heroFoldPre: number;
  heroFaceRaisePre: number;
  heroBetRaisePost: number;
  heroActPost: number;
  handsTracked: number;
}

export interface AdaptationContext {
  /** Whether Hero is still active (has not folded) in the current pot. */
  heroInPot?: boolean;
  /** Current street of the decision. */
  street?: Street;
  /** Whether the acting agent can check (first to act / checked to). */
  canCheck?: boolean;
  /** Number of remaining opponents in the pot. */
  opponents?: number;
  /** Preflop pot state when deciding an opening action. */
  situation?: PreflopSituation;
  /** Whether Hero sits in the blinds (SB or BB) in this hand. */
  heroInBlinds?: boolean;
}

export interface AdaptedProfileResult {
  effective: StyleProfile;
  adaptationTag: string | null;
  explanation: string | null;
}

export interface AdaptationSummary {
  enabled: boolean;
  tag: string | null;
  explanation: string | null;
  handsTracked: number;
  postflopFoldPct: number;
  preflopFoldPct: number;
  postflopAggressionPct: number;
}

/**
 * What a Balanced player does at a table of five Balanced agents, measured by
 * `pnpm adaptation-benchmark --calibrate` (5 seeds x 4,000 hands, seeds 9001-9005, never used for
 * evaluation): folds 20.2% of bets after the flop, folds 90.7% of raises before the flop, bets or
 * raises in 32.6% of its decisions after the flop. A player who matches these gets no read.
 */
export const READ_PRIORS = { foldPost: 0.2, foldPre: 0.91, aggPost: 0.33 } as const;
const PRIOR_FOLD_POST = READ_PRIORS.foldPost;
const PRIOR_FOLD_PRE = READ_PRIORS.foldPre;
const PRIOR_AGG_POST = READ_PRIORS.aggPost;
/** Pseudo-observations of the prior when estimating the player's rates. */
const M_ONLINE = 10;
const MIN_OBSERVATIONS_FOR_READ = 4;

/** When a tendency counts as clear enough to act on. */
export interface EvidenceRule {
  minChances: number;
  /** Smallest distance from the prior that matters. */
  minEffect: number;
  /** Standard errors of evidence needed. */
  z: number;
  /**
   * How much wider the spread of a player's rate is than coin-flip noise: decisions in one hand
   * are not independent. Measured by `pnpm adaptation-benchmark --calibrate`.
   */
  designEffect: number;
}

/**
 * Chosen with `--calibrate` on 20 sessions of a Balanced player (seeds 9101-9120): its rates spread 1.4 to 1.8
 * times wider than coin-flip noise, so the design effect is 2; 2.5 standard errors is the smallest threshold that
 * keeps a false read to at most 1 session in 20 at the end and under 5% of hands during play (it measured 1 in 20
 * and 3.5%). Two standard errors without the design effect gave a false read during 24.5% of hands.
 */
export const EVIDENCE_RULE: EvidenceRule = { minChances: 6, minEffect: 0.06, z: 2.5, designEffect: 2 };

/** Whether `times` out of `chances` is clearly different from the prior under the rule. */
export function isClearTendency(times: number, chances: number, prior: number, rule: EvidenceRule = EVIDENCE_RULE): boolean {
  if (chances < rule.minChances) return false;
  const observed = times / chances;
  const z = (observed - prior) / Math.sqrt((rule.designEffect * prior * (1 - prior)) / chances);
  return Math.abs(observed - prior) >= rule.minEffect && Math.abs(z) >= rule.z;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

export function createHeroTendencies(): HeroTendencies {
  return {
    heroFoldPost: 0,
    heroFaceBetPost: 0,
    heroFoldPre: 0,
    heroFaceRaisePre: 0,
    heroBetRaisePost: 0,
    heroActPost: 0,
    handsTracked: 0,
  };
}

/**
 * Updates Hero's cross-hand session tendencies from one completed hand record.
 * Mirrors the exact street and to-call rules of the replay engine.
 */
export function updateHeroTendencies(prev: HeroTendencies, record: HandRecord): HeroTendencies {
  const hero = record.heroSeat;
  const seatCount = record.seats.length;
  if (hero < 0 || hero >= seatCount || record.bigBlind <= 0) {
    return { ...prev, handsTracked: prev.handsTracked + 1 };
  }

  let heroFoldPost = prev.heroFoldPost;
  let heroFaceBetPost = prev.heroFaceBetPost;
  let heroFoldPre = prev.heroFoldPre;
  let heroFaceRaisePre = prev.heroFaceRaisePre;
  let heroBetRaisePost = prev.heroBetRaisePost;
  let heroActPost = prev.heroActPost;

  const ledger = new Ledger(record);
  let currentBet = record.bigBlind;
  let preflopRaises = 0;

  for (const action of record.actions) {
    if (action.seat < 0 || action.seat >= seatCount) continue;
    if (ledger.enter(action.street)) currentBet = 0;

    const isAggressive = action.type === 'bet' || action.type === 'raise';

    if (action.seat === hero && action.type !== 'post') {
      const toCall = ledger.toCall(hero, currentBet);

      if (ledger.street === 'preflop') {
        if (preflopRaises >= 1 && toCall > 0) {
          heroFaceRaisePre += 1;
          if (action.type === 'fold') heroFoldPre += 1;
        }
      } else {
        heroActPost += 1;
        if (isAggressive) heroBetRaisePost += 1;
        if (toCall > 0) {
          heroFaceBetPost += 1;
          if (action.type === 'fold') heroFoldPost += 1;
        }
      }
    }

    ledger.apply(action);
    if (action.to > currentBet) currentBet = action.to;
    if (ledger.street === 'preflop' && isAggressive) preflopRaises += 1;
  }

  return {
    heroFoldPost,
    heroFaceBetPost,
    heroFoldPre,
    heroFaceRaisePre,
    heroBetRaisePost,
    heroActPost,
    handsTracked: prev.handsTracked + 1,
  };
}

type ReadKind = 'foldPost' | 'foldPre' | 'aggPost';

interface Tendency {
  kind: ReadKind;
  /** Smoothed rate. */
  rate: number;
  /** How far the smoothed rate is from the prior, counted only when the evidence is clear; otherwise 0. */
  delta: number;
  /** Standard errors between the observed rate and the prior. */
  z: number;
}

function tendency(kind: ReadKind, prior: number, times: number, chances: number): Tendency {
  const rate = (M_ONLINE * prior + times) / (M_ONLINE + chances);
  const observed = chances > 0 ? times / chances : prior;
  const z = chances > 0 ? (observed - prior) / Math.sqrt((EVIDENCE_RULE.designEffect * prior * (1 - prior)) / chances) : 0;
  return { kind, rate, delta: isClearTendency(times, chances, prior) ? rate - prior : 0, z };
}

interface TendencyPosteriors {
  fFoldPost: number;
  fFoldPre: number;
  fAggPost: number;
  deltaFoldPost: number;
  deltaFoldPre: number;
  deltaAggPost: number;
  totalObs: number;
  clear: Tendency[];
}

function computePosteriors(tendencies: HeroTendencies): TendencyPosteriors {
  const foldPost = tendency('foldPost', PRIOR_FOLD_POST, tendencies.heroFoldPost, tendencies.heroFaceBetPost);
  const foldPre = tendency('foldPre', PRIOR_FOLD_PRE, tendencies.heroFoldPre, tendencies.heroFaceRaisePre);
  const aggPost = tendency('aggPost', PRIOR_AGG_POST, tendencies.heroBetRaisePost, tendencies.heroActPost);
  return {
    fFoldPost: foldPost.rate,
    fFoldPre: foldPre.rate,
    fAggPost: aggPost.rate,
    deltaFoldPost: foldPost.delta,
    deltaFoldPre: foldPre.delta,
    deltaAggPost: aggPost.delta,
    totalObs: tendencies.heroFaceBetPost + tendencies.heroFaceRaisePre + tendencies.heroActPost,
    clear: [foldPost, foldPre, aggPost].filter((entry) => entry.delta !== 0),
  };
}

/** One read per direction of each tendency, each with its own tag; every explanation matches what the agents change below. */
const READS: Record<ReadKind, { more: { tag: string; explanation: string }; less: { tag: string; explanation: string } }> = {
  foldPost: {
    more: {
      tag: 'You fold to bets',
      explanation:
        'You folded to many bets after the flop, so the agents bet into you more often on the flop and raise your blinds more. Call or raise more often with a pair or a good draw.',
    },
    less: {
      tag: 'You call bets',
      explanation:
        'You called most bets after the flop, so the agents bluff you less and bet bigger with good hands. Fold weak pairs to big bets.',
    },
  },
  foldPre: {
    more: {
      tag: 'You fold to raises',
      explanation:
        'You folded to most raises before the flop, so the agents raise your blinds more often. Defend your blinds with playable hands.',
    },
    less: {
      tag: 'You call raises',
      explanation:
        'You called many raises before the flop, so the agents bluff less and bet bigger with good hands. Believe their big bets after the flop.',
    },
  },
  aggPost: {
    more: {
      tag: 'You bet a lot',
      explanation:
        'You bet or raised often after the flop, so the agents call you more and let you bet into their good hands. Bet less often without a pair or a draw.',
    },
    less: {
      tag: 'You rarely bet',
      explanation: 'You rarely bet after the flop, so the agents fold more often when you finally do. Bet your good hands.',
    },
  },
};

/** How often the agents bluff a player: less often after a read that the player calls, more often after a read that the player folds to bets. */
export type BluffLevel = 'few' | 'some' | 'many';

/** The agents' bluffing against a player with this read; a player with no read, or any other read, gets their usual share. */
export function bluffLevelFor(tag: string | null): BluffLevel {
  if (tag === READS.foldPost.less.tag || tag === READS.foldPre.less.tag) return 'few';
  if (tag === READS.foldPost.more.tag) return 'many';
  return 'some';
}

const timesOf = (times: number, chances: number): string => `${String(times)} of ${String(chances)} ${chances === 1 ? 'time' : 'times'}`;

/**
 * The counts behind a read, in one plain sentence: what the agents saw before they changed their
 * play. Null for a tag this table does not use.
 */
export function readEvidence(tag: string, tendencies: HeroTendencies): string | null {
  const kind = (Object.keys(READS) as ReadKind[]).find((key) => READS[key].more.tag === tag || READS[key].less.tag === tag);
  switch (kind) {
    case 'foldPost':
      return `Facing a bet after the flop you folded ${timesOf(tendencies.heroFoldPost, tendencies.heroFaceBetPost)}.`;
    case 'foldPre':
      return `Facing a raise before the flop you folded ${timesOf(tendencies.heroFoldPre, tendencies.heroFaceRaisePre)}.`;
    case 'aggPost':
      return `After the flop you bet or raised ${timesOf(tendencies.heroBetRaisePost, tendencies.heroActPost)}.`;
    case undefined:
      return tag === NO_PATTERN.tag ? `Over ${String(tendencies.handsTracked)} ${tendencies.handsTracked === 1 ? 'hand' : 'hands'} nothing in your play stands out yet.` : null;
  }
}

const NO_PATTERN = {
  tag: 'No clear pattern',
  explanation: 'Nothing in your play stands out yet, so the agents keep their normal style.',
};

function readLabelAndExplanation(post: TendencyPosteriors): { tag: string | null; explanation: string | null } {
  if (post.totalObs < MIN_OBSERVATIONS_FOR_READ) return { tag: null, explanation: null };
  const strongest = [...post.clear].sort((a, b) => Math.abs(b.z) - Math.abs(a.z))[0];
  if (strongest === undefined) return NO_PATTERN;
  const read = READS[strongest.kind];
  return strongest.delta > 0 ? read.more : read.less;
}

/**
 * Shifts an agent's style against the player's clear tendencies. The rules are hand-tuned and bounded;
 * the idea of modelling an opponent by its deviations from a baseline strategy follows Ganzfried and
 * Sandholm, "Game Theory-Based Opponent Modeling in Large Imperfect-Information Games", AAMAS 2011.
 * Only tendencies with clear evidence (see `tendency`) move anything.
 */
export function adaptProfileToHero(
  base: StyleProfile,
  tendencies: HeroTendencies,
  context?: AdaptationContext,
): AdaptedProfileResult {
  const post = computePosteriors(tendencies);
  const { tag, explanation } = readLabelAndExplanation(post);

  // Only deviate when Hero is still in the hand and some tendency is clear; otherwise the agent plays its own style.
  if (context?.heroInPot === false || post.totalObs < MIN_OBSERVATIONS_FOR_READ || post.clear.length === 0) {
    return {
      effective: { ...base, enter: { ...base.enter } },
      adaptationTag: tag,
      explanation,
    };
  }

  const overFoldsPost = Math.max(0, post.deltaFoldPost);
  const overCallsPost = Math.max(0, -post.deltaFoldPost);
  const overFoldsPre = Math.max(0, post.deltaFoldPre);
  const overCallsPre = Math.max(0, -post.deltaFoldPre);
  const overAggroPost = Math.max(0, post.deltaAggPost);
  const passivePost = Math.max(0, -post.deltaAggPost);

  // 1. Steal blinds wider when Hero over-folds (pre-flop or post-flop), only unopened with Hero in the blinds.
  const stealSignal = clamp(overFoldsPost * 2.4 + overFoldsPre * 1.2, 0, 1);
  // Flop stabs only pay against players who enter WIDE and then give up post-flop (fit-or-fold).
  // A very tight pre-flop range (a "rock") arrives at the flop with strong hands, so stabbing into it loses.
  const stabSignal = clamp(overFoldsPost * 2.4 - overFoldsPre * 8, 0, 1);
  const allowBlindSteal =
    context === undefined || (context.situation === 'unopened' && context.heroInBlinds === true);

  // 2. One-and-done flop stab vs over-folders: pressure flops when checked to HU, NEVER 3-barrel air or bluff-raise tight players!
  const isFlopStabSpot =
    context === undefined ||
    (context.street === 'flop' && context.canCheck === true && (context.opponents ?? 1) === 1);

  // 3. Anti-station / anti-calling pressure: slash bluffs, value-bet thinner, bet much bigger for value.
  const callDownSignal = clamp(overCallsPost * 4.0 + overCallsPre * 1.4, 0, 1);

  // 4. Anti-hyper-bluffer / maniac: call their loose preflop opens wider, stop bluffing into them, bet big for value, avoid spewing with air.
  const aggroSignal = clamp(overAggroPost * 4.0, 0, 1);

  let enter = { ...base.enter };
  let raiseEntry = base.raiseEntry;
  if (allowBlindSteal && stealSignal > 0.15) {
    enter = {
      early: clamp(Math.round(base.enter.early - 1 * stealSignal), 5, 10),
      middle: clamp(Math.round(base.enter.middle - 1 * stealSignal), 4, 10),
      late: clamp(Math.round(base.enter.late - 3 * stealSignal), 3, 10),
    };
    raiseEntry = clamp(base.raiseEntry + 0.18 * stealSignal, 0.3, 0.98);
  }

  // Against hyper-aggressive openers, widen preflop flatting ranges; against tight over-folders, fold tighter to their raises.
  const callRaise = clamp(
    Math.round(base.callRaise - 3.2 * aggroSignal + 2.2 * stealSignal),
    6,
    12,
  );
  const callReraise = clamp(
    Math.round(base.callReraise - 3.2 * aggroSignal + 2.0 * stealSignal),
    8,
    15,
  );
  const reraise = clamp(
    Math.round(base.reraise - 1.5 * aggroSignal + 1.5 * stealSignal),
    10,
    15,
  );

  // Value-bet thinner against calling stations and hyper-bluffers.
  const valueThreshold = clamp(
    base.valueThreshold - 0.14 * callDownSignal - 0.08 * aggroSignal + 0.04 * stealSignal,
    0.52,
    0.84,
  );

  // Bet bigger for fat value vs stations and maniacs; smaller cheap probe stabs on flops vs over-folders.
  let betSize = clamp(
    base.betSize + 0.33 * callDownSignal + 0.25 * aggroSignal,
    0.45,
    1.0,
  );
  if (stabSignal > 0.18 && isFlopStabSpot) {
    betSize = clamp(base.betSize - 0.12 * stabSignal, 0.48, 0.72);
  }

  // Call margin: respect passive/tight players when they suddenly bet (+callMargin); against hyper-bluffers,
  // stay disciplined (avoid calling pure air vs huge overbets while capturing value via wide preflop calls + thin value bets).
  const callMargin = clamp(
    base.callMargin +
      0.10 * clamp(passivePost * 3.5, 0, 1) -
      0.03 * aggroSignal,
    0.02,
    0.26,
  );

  // Bluffing: stab flops aggressively vs over-folders (0% air barrels on later streets or bluff-raises),
  // and slash bluffs to near zero vs calling stations and hyper-bluffers.
  let bluff = clamp(
    base.bluff - 0.13 * callDownSignal - 0.11 * aggroSignal,
    0.01,
    0.48,
  );
  if (stealSignal > 0.15) {
    bluff =
      isFlopStabSpot && stabSignal > 0.15
        ? clamp(base.bluff + 0.42 * stabSignal, 0.01, 0.56)
        : clamp(base.bluff * (1 - 0.85 * stealSignal), 0.0, 0.12);
  }

  const effective: StyleProfile = {
    enter,
    raiseEntry,
    callRaise,
    reraise,
    callReraise,
    valueThreshold,
    raiseThreshold: base.raiseThreshold,
    callMargin,
    bluff,
    betSize,
  };

  return { effective, adaptationTag: tag, explanation };
}

/** Builds a plain-English table summary of how adaptive agents currently read Hero. */
export function summarizeAdaptation(tendencies: HeroTendencies, enabled: boolean): AdaptationSummary {
  const post = computePosteriors(tendencies);
  const { tag, explanation } = enabled ? readLabelAndExplanation(post) : { tag: null, explanation: null };
  return {
    enabled,
    tag,
    explanation,
    handsTracked: tendencies.handsTracked,
    postflopFoldPct: Math.round(post.fFoldPost * 100),
    preflopFoldPct: Math.round(post.fFoldPre * 100),
    postflopAggressionPct: Math.round(post.fAggPost * 100),
  };
}

/** Creates a playable Bot from any StyleProfile via the shared style bot factory. */
export function createStyleAgent(profile: StyleProfile, id: StyleId = 'solid'): Bot {
  return styleBot(profile, id);
}

export const BASELINE_STYLE_PROFILE: StyleProfile = BOTS.solid.profile;
