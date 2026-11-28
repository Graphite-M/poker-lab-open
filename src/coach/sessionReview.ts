import { leakOf, type Analysis, type LeakId } from '../analysis/analyze';
import { isSyntheticDemo } from '../analysis/demoHistory';
import { replayHero, type HeroDecision } from '../analysis/replay';
import { handClassOf } from '../core/hands';
import { RANK_SYMBOLS } from '../core/cards';
import type { Street } from '../game/engine';
import type { HandRecord } from '../game/record';
import { CHIPS_PER_BB, DRILL_NAME, LEAK_RULE, LEAK_TITLE, POSITION_NAME, topicName } from '../text/en';
import { isPreflopTopic, type DrillId, type PracticeFocus } from '../trainer/drills';
import { emptyProgress, type Progress } from '../trainer/progress';

/**
 * The session review sends totals only: counts, shares and chip sums over many hands, and the
 * patterns behind each kind of mistake as counts too (in which seats, on which rounds, with which kind
 * of starting hand, linked to which other mistake), plus the player's own Practice scores.
 * No hand, card, screen name, hand id or date is part of it, so a study plan can be asked of a cloud
 * model without sending anyone's hand history, imported hands included.
 */

export interface MistakeTotal {
  id: LeakId;
  title: string;
  /** Decisions with this mistake. */
  count: number;
  /** Hands those decisions were in. */
  hands: number;
  /** The combined result of those whole hands, not the cost of the mistake alone. */
  chips: number;
  /** What to do instead, in one plain rule. */
  rule: string;
  drill: string;
  /** Where the mistake happened, most often first: seat names ("Big Blind") with counts. */
  seats: PatternCount[];
  /** After the flop: the rounds ("on the river") with counts; empty for mistakes before the flop. */
  rounds: PatternCount[];
  /** Before the flop: the kinds of starting hand ("different-suit hands") with counts; empty after the flop. */
  handKinds: PatternCount[];
  /** The Practice topic that trains this mistake where it happened most, with the player's score there. */
  practice: PracticeTarget;
}

export interface PatternCount {
  name: string;
  count: number;
}

export interface PracticeTarget {
  drill: string;
  /** The topic's name in Practice, or null when the drill has no topic for this spot. */
  topic: string | null;
  answered: number;
  correct: number;
}

export interface SeatTotal {
  seat: string;
  hands: number;
  playedPct: number;
  chips: number;
}

export interface SessionAggregate {
  hands: number;
  tableHands: number;
  importedHands: number;
  decisions: number;
  matchedPct: number;
  netChips: number;
  playedPct: number;
  raisedPct: number;
  mistakes: MistakeTotal[];
  seats: SeatTotal[];
  /** Hands with a mistake before the flop (entering with a hand the chart folds). */
  looseStarts: number;
  /** Of those, hands where the player also called a bet after the flop that the plan folds. */
  linkedCalls: number;
  /** Seat, round and hand-kind names the patterns name: a study plan's summary must use one. */
  patternTerms: string[];
}

const TOP_MISTAKES = 5;

const LEAK_DRILL: Record<LeakId, DrillId> = {
  limp: 'preflop',
  looseOpen: 'preflop',
  missedOpen: 'preflop',
  looseCall: 'preflop',
  missedReraise: 'preflop',
  looseReraise: 'preflop',
  tightFold: 'preflop',
  bluff: 'postflop',
  thinBet: 'postflop',
  passive: 'postflop',
  callTopPair: 'postflop',
  callWeakPair: 'postflop',
  callDraw: 'price',
  callNothing: 'postflop',
  overfold: 'solver',
};

const pct = (share: number): number => Math.round(share * 100);
const chips = (bigBlinds: number): number => Math.round(bigBlinds * CHIPS_PER_BB);

const STREET_PHRASE: Record<Exclude<Street, 'preflop'>, string> = { flop: 'on the flop', turn: 'on the turn', river: 'on the river' };

/** Mistakes that enter a pot the chart stays out of. */
const LOOSE_STARTS: ReadonlySet<LeakId> = new Set(['limp', 'looseOpen', 'looseCall', 'looseReraise']);
/** Calls after the flop that the plan folds. */
const LOOSE_CALLS: ReadonlySet<LeakId> = new Set(['callTopPair', 'callWeakPair', 'callDraw', 'callNothing']);

/** A starting hand by kind, for patterns a beginner can see: "pairs", "hands with an ace", "different-suit hands". */
export function handKindOf(handClass: string): string {
  const high = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const low = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  if (high === low) return 'pairs';
  if (high === RANK_SYMBOLS.indexOf('A')) return 'hands with an ace';
  if (low >= RANK_SYMBOLS.indexOf('T')) return 'two high cards';
  return handClass.endsWith('s') ? 'same-suit hands' : 'different-suit hands';
}

/** The Practice drill topic that trains one mistaken decision, or null when its drill has none for that spot. */
function topicBucket(decision: HeroDecision, drill: DrillId): string | null {
  if (decision.street === 'preflop') {
    if (drill !== 'preflop') return null;
    const situation = decision.situation === 'unopened' || decision.situation === 'limped' ? 'unopened' : decision.situation;
    const bucket = `${situation}:${decision.position}`;
    return isPreflopTopic(bucket) ? bucket : null;
  }
  if (drill === 'postflop') return decision.spot.made;
  if (drill === 'price') return decision.spot.callEndsBetting && decision.spot.cardsToCome === 2 ? 'twoCards' : 'oneCard';
  if (drill === 'solver' && decision.street !== 'flop') return `${decision.street}:${decision.spot.facingRaise ? 'raise' : decision.spot.toCall > 0 ? 'bet' : 'open'}`;
  return null;
}

function counted(names: readonly string[]): PatternCount[] {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

interface LeakSpot {
  decision: HeroDecision;
  seat: string;
  handId: string;
  handClass: string;
}

/** Every mistaken decision of the saved hands, by kind of mistake. */
function leakSpots(records: readonly HandRecord[]): Map<LeakId, LeakSpot[]> {
  const spots = new Map<LeakId, LeakSpot[]>();
  for (const record of records) {
    const position = record.seats[record.heroSeat]?.position;
    if (position === undefined) continue;
    for (const decision of replayHero(record)) {
      const id = leakOf(decision);
      if (id === null) continue;
      const handClass = handClassOf(record.heroCards[0], record.heroCards[1]);
      spots.set(id, [...(spots.get(id) ?? []), { decision, seat: POSITION_NAME[position], handId: record.id, handClass }]);
    }
  }
  return spots;
}

export interface PracticeRecommendation {
  focus: PracticeFocus;
  mistake: LeakId;
  hands: number;
  sampleSize: number;
  source: 'personal' | 'demo';
}

const RECENT_HANDS = 50;

/** Recommends a drill when the same trainable mistake occurs in at least two distinct hands.
 * Records are ordered oldest first by the hand store.
 */
export function recommendPractice(records: readonly HandRecord[]): PracticeRecommendation | null {
  const personal = records.filter((record) => !isSyntheticDemo(record.id));
  const source = personal.length > 0 ? 'personal' : 'demo';
  const sample = (source === 'personal' ? personal : records).slice(-RECENT_HANDS);
  const candidates: { focus: PracticeFocus; mistake: LeakId; hands: number; decisions: number }[] = [];
  for (const [mistake, spots] of leakSpots(sample)) {
    const drill = LEAK_DRILL[mistake];
    if (drill !== 'preflop' && drill !== 'price' && mistake !== 'callWeakPair') continue;
    const buckets = new Map<string, { hands: Set<string>; decisions: number }>();
    for (const spot of spots) {
      const bucket = topicBucket(spot.decision, drill);
      if (bucket === null) continue;
      const group = buckets.get(bucket) ?? { hands: new Set<string>(), decisions: 0 };
      group.hands.add(spot.handId);
      group.decisions += 1;
      buckets.set(bucket, group);
    }
    for (const [bucket, group] of buckets) {
      if (group.hands.size < 2) continue;
      const focus: PracticeFocus = mistake === 'callWeakPair'
        ? { drill: 'postflop', bucket, facingBet: true }
        : { drill: drill === 'price' ? 'price' : 'preflop', bucket };
      candidates.push({ focus, mistake, hands: group.hands.size, decisions: group.decisions });
    }
  }
  candidates.sort((a, b) =>
    b.hands - a.hands || b.decisions - a.decisions || a.mistake.localeCompare(b.mistake) || a.focus.bucket.localeCompare(b.focus.bucket),
  );
  const best = candidates[0];
  if (best === undefined) return null;
  return { focus: best.focus, mistake: best.mistake, hands: best.hands, sampleSize: sample.length, source };
}

function practiceTarget(id: LeakId, spots: readonly LeakSpot[], progress: Progress): PracticeTarget {
  const drill = LEAK_DRILL[id];
  const buckets = counted(spots.flatMap((spot) => topicBucket(spot.decision, drill) ?? []));
  const bucket = buckets[0]?.name ?? null;
  const score = bucket === null ? progress[drill] : (progress[drill].buckets[bucket] ?? { answered: 0, correct: 0 });
  return {
    drill: DRILL_NAME[drill],
    topic: bucket === null ? null : topicName(drill, bucket),
    answered: score.answered,
    correct: score.correct,
  };
}

/** Builds the anonymous totals from the Stats analysis, the saved records and the player's Practice scores. */
export function buildSessionAggregate(analysis: Analysis, records: readonly HandRecord[], progress: Progress = emptyProgress()): SessionAggregate {
  const spots = leakSpots(records);
  const top = analysis.leaks.slice(0, TOP_MISTAKES);
  const mistakes: MistakeTotal[] = top.map((leak) => {
    const own = spots.get(leak.id) ?? [];
    return {
      id: leak.id,
      title: LEAK_TITLE[leak.id],
      count: leak.count,
      hands: leak.handIds.length,
      chips: chips(leak.netBb),
      rule: LEAK_RULE[leak.id],
      drill: DRILL_NAME[LEAK_DRILL[leak.id]],
      seats: counted(own.map((spot) => spot.seat)),
      rounds: counted(own.flatMap((spot) => (spot.decision.street === 'preflop' ? [] : [STREET_PHRASE[spot.decision.street]]))),
      handKinds: counted(own.flatMap((spot) => (spot.decision.street === 'preflop' ? [handKindOf(spot.handClass)] : []))),
      practice: practiceTarget(leak.id, own, progress),
    };
  });
  const handsWith = (ids: ReadonlySet<LeakId>): Set<string> =>
    new Set([...spots.entries()].filter(([id]) => ids.has(id)).flatMap(([, list]) => list.map((spot) => spot.handId)));
  const looseStartHands = handsWith(LOOSE_STARTS);
  const looseCallHands = handsWith(LOOSE_CALLS);
  const patternTerms = [
    ...new Set(
      mistakes
        .slice(0, 3)
        .flatMap((mistake) => [mistake.seats[0]?.name, mistake.rounds[0]?.name.replace(/^on the /u, ''), mistake.handKinds[0]?.name])
        .flatMap((term) => (term === undefined ? [] : [term])),
    ),
  ];
  return {
    hands: analysis.hands,
    tableHands: records.filter((record) => record.source === 'sparring').length,
    importedHands: records.filter((record) => record.source === 'import').length,
    decisions: analysis.decisions,
    matchedPct: pct(analysis.schemaAccuracy),
    netChips: chips(analysis.netBb),
    playedPct: pct(analysis.vpip),
    raisedPct: pct(analysis.pfr),
    mistakes,
    seats: analysis.byPosition.map((line) => ({
      seat: POSITION_NAME[line.position],
      hands: line.hands,
      playedPct: pct(line.vpip),
      chips: chips(line.netBb),
    })),
    looseStarts: looseStartHands.size,
    linkedCalls: [...looseStartHands].filter((id) => looseCallHands.has(id)).length,
    patternTerms,
  };
}


const times = (count: number): string => (count === 1 ? '1 time' : `${String(count)} times`);
const handsCount = (count: number): string => (count === 1 ? '1 hand' : `${String(count)} hands`);

/** "won 120 chips", "lost 2634 chips", "broke even": a result without a minus sign to misread. */
function resultWords(value: number): string {
  if (value > 0) return `won ${String(value)} ${value === 1 ? 'chip' : 'chips'}`;
  if (value < 0) return `lost ${String(-value)} ${value === -1 ? 'chip' : 'chips'}`;
  return 'broke even';
}

const countsText = (counts: readonly PatternCount[]): string => counts.map((entry) => `${entry.name} ${times(entry.count)}`).join(', ');

/** "the Before Flop drill, topic "Facing Raise · Big Blind", practised there 12 times with 7 right". */
function practiceText(practice: PracticeTarget): string {
  const where = practice.topic === null ? `the ${practice.drill} drill` : `the ${practice.drill} drill, topic "${practice.topic}"`;
  const score =
    practice.answered === 0
      ? 'which you have not practised yet (0 answers there)'
      : `where you have ${String(practice.correct)} of ${String(practice.answered)} answers right`;
  return `${where}, ${score}`;
}

function mistakeLine(mistake: MistakeTotal): string {
  return [
    `Leak: ${mistake.title}, ${times(mistake.count)} in ${handsCount(mistake.hands)}.`,
    mistake.seats.length === 0 ? '' : `Seats: ${countsText(mistake.seats)}.`,
    mistake.rounds.length === 0 ? '' : `Rounds: ${countsText(mistake.rounds)}.`,
    mistake.handKinds.length === 0 ? '' : `Starting hands: ${countsText(mistake.handKinds)}.`,
    `Rule: ${mistake.rule}`,
    `Practice: ${practiceText(mistake.practice)}.`,
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/** The totals as fact sentences: what the model reads and what the verifier allows. */
export function aggregateLines(aggregate: SessionAggregate): string[] {
  return [
    `Hands reviewed: ${String(aggregate.hands)} (${String(aggregate.tableHands)} against the table agents, ${String(aggregate.importedHands)} imported).`,
    `Decisions checked against the plan: ${String(aggregate.decisions)}, of which ${String(aggregate.matchedPct)}% matched.`,
    `Overall result: you ${resultWords(aggregate.netChips)}.`,
    `Played ${String(aggregate.playedPct)}% of hands and raised before the flop in ${String(aggregate.raisedPct)}% of hands.`,
    ...aggregate.mistakes.map(mistakeLine),
    aggregate.linkedCalls === 0
      ? ''
      : `Linked: in ${String(aggregate.linkedCalls)} of the ${handsCount(aggregate.looseStarts)} where you entered a pot the chart stays out of, you also called a bet after the flop that the plan folds.`,
    ...aggregate.seats.map(
      (seat) => `Seat ${seat.seat}: ${handsCount(seat.hands)}, played ${String(seat.playedPct)}%, ${resultWords(seat.chips)}.`,
    ),
    `Practice drills in the app: ${Object.values(DRILL_NAME).join(', ')}.`,
  ].filter((line) => line !== '');
}

export interface StudyPlan {
  summary: string;
  steps: [string, string, string];
}

/** Steps for drills no mistake named yet, in the order a beginner needs them. */
const GENERAL_STEPS: readonly { drill: DrillId; text: string }[] = [
  { drill: 'preflop', text: `Play the starting-hand chart until it feels automatic. Drill: ${DRILL_NAME.preflop}.` },
  { drill: 'price', text: `Compare your draw odds with the call price before you call with a draw. Drill: ${DRILL_NAME.price}.` },
  { drill: 'postflop', text: `After the flop, bet strong hands and check weak ones. Drill: ${DRILL_NAME.postflop}.` },
  { drill: 'solver', text: `Work through the decisions on the last two cards. Drill: ${DRILL_NAME.solver}.` },
];

/** "4 of them in the Big Blind", "3 of them on the river", or empty when the mistake happened once. */
function whereMost(mistake: MistakeTotal): string {
  const place = mistake.rounds[0] ?? mistake.seats[0];
  if (place === undefined || mistake.count < 2) return '';
  const words = mistake.rounds[0] !== undefined ? place.name : place.name.endsWith('Blind') ? `in the ${place.name}` : `from ${place.name} seats`;
  return place.count === mistake.count ? `, all ${words}` : `, ${String(place.count)} of them ${words}`;
}

/** One study step: the drill and its topic, why, with the real counts, and the player's score there. */
function mistakeStep(mistake: MistakeTotal): string {
  const { practice } = mistake;
  const where = practice.topic === null ? `${practice.drill} drill` : `${practice.drill} drill, topic "${practice.topic}"`;
  const score =
    practice.answered === 0 ? 'You have not practised it yet.' : `So far ${String(practice.correct)} of ${String(practice.answered)} right there.`;
  return `${where}: ${mistake.title.toLowerCase()} happened ${times(mistake.count)}${whereMost(mistake)}. ${mistake.rule} ${score}`;
}

/** The offline study plan, written from the totals alone: the biggest pattern, then one drill per repeated mistake. */
export function offlineStudyPlan(aggregate: SessionAggregate): StudyPlan {
  const [first] = aggregate.mistakes;
  const matched = `Across ${handsCount(aggregate.hands)}, ${String(aggregate.matchedPct)}% of your decisions matched the plan`;
  // Mistakes come most frequent first, the costlier first among equals; a tie is named as a tie.
  const tied = first === undefined ? [] : aggregate.mistakes.filter((mistake) => mistake.count === first.count).slice(0, 2);
  const [second] = tied.slice(1);
  const linked =
    aggregate.linkedCalls === 0
      ? ''
      : ` In ${String(aggregate.linkedCalls)} of the ${handsCount(aggregate.looseStarts)} where you entered a pot the chart stays out of, you also called a bet after the flop that the plan folds: the trouble starts with the starting hand.`;
  let summary: string;
  if (first === undefined) summary = `${matched}, and no mistake repeats yet.`;
  else if (second !== undefined) {
    summary = `${matched}. Your most frequent mistakes were ${first.title.toLowerCase()} and ${second.title.toLowerCase()}, ${times(first.count)} each${whereMost(first)}.${linked}`;
  } else {
    summary = `${matched}. Your most frequent mistake was ${first.title.toLowerCase()}: ${times(first.count)} in ${handsCount(first.hands)}${whereMost(first)}.${linked}`;
  }
  const mistakeSteps = aggregate.mistakes.slice(0, 3).map(mistakeStep);
  const used = new Set(aggregate.mistakes.slice(0, 3).map((mistake) => mistake.drill));
  const general = GENERAL_STEPS.filter((step) => !used.has(DRILL_NAME[step.drill])).map((step) => step.text);
  const steps = [...mistakeSteps, ...general];
  return { summary, steps: [steps[0] ?? '', steps[1] ?? '', steps[2] ?? ''] };
}

/** What is stored in Firestore for one review: the plan, its source and the mistake totals. Nothing else. */
export interface ReviewDocument {
  summary: string;
  steps: string[];
  source: 'on_device' | 'in_cloud' | 'offline';
  model: string | null;
  hands: number;
  matchedPct: number;
  mistakes: { id: LeakId; title: string; count: number; hands: number; chips: number }[];
}

export function reviewDocument(
  aggregate: SessionAggregate,
  plan: StudyPlan,
  source: ReviewDocument['source'],
  model: string | null,
): ReviewDocument {
  return {
    summary: plan.summary,
    steps: [...plan.steps],
    source,
    model,
    hands: aggregate.hands,
    matchedPct: aggregate.matchedPct,
    mistakes: aggregate.mistakes.map((mistake) => ({
      id: mistake.id,
      title: mistake.title,
      count: mistake.count,
      hands: mistake.hands,
      chips: mistake.chips,
    })),
  };
}
