import { handClassOf } from '../core/hands';
import type { PositionGroup } from '../core/positions';
import type { HandRecord } from '../game/record';
import { replayHero, type HeroDecision } from './replay';

/** A repeated way of departing from the schemas. */
export type LeakId =
  | 'limp'
  | 'looseOpen'
  | 'missedOpen'
  | 'looseCall'
  | 'missedReraise'
  | 'looseReraise'
  | 'tightFold'
  | 'bluff'
  | 'thinBet'
  | 'passive'
  | 'callTopPair'
  | 'callWeakPair'
  | 'callDraw'
  | 'callNothing'
  | 'overfold';

export interface Leak {
  id: LeakId;
  /** How many decisions showed the leak. */
  count: number;
  /** The hands those decisions belong to. */
  handIds: string[];
  /** Combined result of those hands in big blinds. */
  netBb: number;
}

export interface PositionLine {
  position: PositionGroup;
  hands: number;
  vpip: number;
  pfr: number;
  netBb: number;
}

/** One hand as a line in a list: enough to recognise it and decide whether to open it. */
export interface HandLine {
  id: string;
  handClass: string;
  position: PositionGroup;
  netBb: number;
  /** Decisions in the hand that departed from the schemas. */
  mistakes: number;
}

export interface Analysis {
  hands: number;
  netBb: number;
  bbPer100: number;
  /** Half-width of the 95% confidence interval in big blinds per 100 hands; null below two hands. */
  margin95: number | null;
  /** Share of hands the hero chose to play. */
  vpip: number;
  /** Share of hands the hero raised before the flop. */
  pfr: number;
  decisions: number;
  /** Share of decisions that matched the schemas. 1 when there were none. */
  schemaAccuracy: number;
  byPosition: PositionLine[];
  leaks: Leak[];
  worstHands: HandLine[];
  /** Every hand, newest first: the screen pages through them, so none is out of reach. */
  handsNewestFirst: HandLine[];
}

const POSITION_ORDER: PositionGroup[] = ['early', 'middle', 'late', 'sb', 'bb'];
const WORST_HANDS_SHOWN = 5;
/** How many hands a list shows before the player asks for more. */
export const HANDS_PER_PAGE = 30;
const Z_95 = 1.96;

const isAggressive = (action: string): boolean => action === 'bet' || action === 'raise';

/** Names the leak behind a decision that departed from the schema. */
export function leakOf(decision: HeroDecision): LeakId | null {
  if (decision.followsSchema) return null;
  const aggressive = isAggressive(decision.action);

  if (decision.street === 'preflop') {
    const firstIn = decision.situation === 'unopened' || decision.situation === 'limped';
    if (firstIn) {
      if (decision.action === 'call') return 'limp';
      return aggressive ? 'looseOpen' : 'missedOpen';
    }
    if (aggressive) return 'looseReraise';
    if (decision.action === 'call') return decision.advice === 'raise' ? 'missedReraise' : 'looseCall';
    return 'tightFold';
  }

  if (aggressive) return decision.spot.made === 'topPair' || decision.spot.made === 'weakPair' ? 'thinBet' : 'bluff';
  if (isAggressive(decision.advice)) return decision.action === 'fold' ? 'overfold' : 'passive';
  if (decision.action === 'fold') return 'overfold';
  if (decision.action !== 'call') return null;
  switch (decision.spot.made) {
    case 'topPair':
      return 'callTopPair';
    case 'weakPair':
      return 'callWeakPair';
    case 'draw':
      return 'callDraw';
    case 'strong':
    case 'nothing':
      return 'callNothing';
  }
}

interface HandSummary {
  record: HandRecord;
  netBb: number;
  position: PositionGroup;
  entered: boolean;
  raised: boolean;
  mistakes: number;
}

function summarize(record: HandRecord): HandSummary | null {
  const position = record.seats[record.heroSeat]?.position;
  if (position === undefined || record.bigBlind <= 0) return null;
  const heroPreflop = record.actions.filter(
    (action) => action.seat === record.heroSeat && action.street === 'preflop' && action.type !== 'post',
  );
  return {
    record,
    netBb: record.heroNet / record.bigBlind,
    position,
    entered: heroPreflop.some((action) => action.type === 'call' || isAggressive(action.type)),
    raised: heroPreflop.some((action) => isAggressive(action.type)),
    mistakes: 0,
  };
}

const share = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);
const sumOf = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** What a list of `total` hands that shows `shown` of them can still add: the next page's size and how many are left. */
export function nextPage(total: number, shown: number): { more: number; left: number } {
  const left = Math.max(0, total - shown);
  return { more: Math.min(HANDS_PER_PAGE, left), left };
}

/** Turns saved hands into the numbers and leaks shown on the analysis screen. */
export function analyze(records: readonly HandRecord[]): Analysis {
  const summaries = records.flatMap((record) => summarize(record) ?? []);
  const hands = summaries.length;
  const results = summaries.map((summary) => summary.netBb);
  const netBb = sumOf(results);
  const mean = share(netBb, hands);
  const variance = hands < 2 ? 0 : sumOf(results.map((result) => (result - mean) ** 2)) / (hands - 1);

  const leaks = new Map<LeakId, Leak>();
  let decisions = 0;
  let followed = 0;
  for (const summary of summaries) {
    for (const decision of replayHero(summary.record)) {
      decisions += 1;
      if (decision.followsSchema) followed += 1;
      else summary.mistakes += 1;
      const id = leakOf(decision);
      if (id === null) continue;
      const leak = leaks.get(id) ?? { id, count: 0, handIds: [], netBb: 0 };
      leak.count += 1;
      if (!leak.handIds.includes(summary.record.id)) {
        leak.handIds.push(summary.record.id);
        leak.netBb += summary.netBb;
      }
      leaks.set(id, leak);
    }
  }

  const byPosition = POSITION_ORDER.flatMap((position) => {
    const seated = summaries.filter((summary) => summary.position === position);
    if (seated.length === 0) return [];
    return [
      {
        position,
        hands: seated.length,
        vpip: share(seated.filter((summary) => summary.entered).length, seated.length),
        pfr: share(seated.filter((summary) => summary.raised).length, seated.length),
        netBb: sumOf(seated.map((summary) => summary.netBb)),
      },
    ];
  });

  const toLine = (summary: HandSummary): HandLine => ({
    id: summary.record.id,
    handClass: handClassOf(summary.record.heroCards[0], summary.record.heroCards[1]),
    position: summary.position,
    netBb: summary.netBb,
    mistakes: summary.mistakes,
  });
  const worstHands = summaries
    .filter((summary) => summary.netBb < 0)
    .sort((a, b) => a.netBb - b.netBb)
    .slice(0, WORST_HANDS_SHOWN)
    .map(toLine);
  const handsNewestFirst = [...summaries].sort((a, b) => b.record.playedAt - a.record.playedAt).map(toLine);

  return {
    hands,
    netBb,
    bbPer100: mean * 100,
    margin95: hands < 2 ? null : Z_95 * Math.sqrt(variance / hands) * 100,
    vpip: share(summaries.filter((summary) => summary.entered).length, hands),
    pfr: share(summaries.filter((summary) => summary.raised).length, hands),
    decisions,
    schemaAccuracy: decisions === 0 ? 1 : followed / decisions,
    byPosition,
    leaks: [...leaks.values()].sort((a, b) => b.count - a.count || a.netBb - b.netBb),
    worstHands,
    handsNewestFirst,
  };
}
