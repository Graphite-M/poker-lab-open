import type { Card } from '../core/cards';
import type { PositionGroup } from '../core/positions';
import { anyTwoCards, bettingPart, rangeOfClasses, type HandRange } from '../core/ranges';
import { CALL_RAISE_HANDS, CALL_RERAISE_HANDS, FOUR_BET_HANDS, RERAISE_HANDS, openRange, openSeatFor } from '../core/schema';
import type { BluffLevel } from '../game/adaptive';
import type { Street } from '../game/engine';
import type { HandRecord } from '../game/record';

/**
 * Who the player's chance to win is measured against at one decision, and how the opponents' likely
 * hands are built. Opponents are assumed to play the lab's own starting-hand chart: a raiser holds the
 * hands the chart raises from that seat, a re-raiser the hands it re-raises, a caller the hands it calls.
 * After the flop the player who bet holds the part of those hands that bets on this board (a pair or
 * better, a draw, and some bluffs). A player who has not shown strength holds random cards.
 */

/** What a player did before the flop, as far as it narrows their hand. */
export type PreflopRole = 'opener' | 'reraiser' | 'fourBettor' | 'caller' | 'reraiseCaller' | 'limper' | 'none';

export type RaiserRole = Extract<PreflopRole, 'opener' | 'reraiser' | 'fourBettor'>;

export type OddsBasis =
  /** Nobody has shown strength yet: random cards. */
  | { kind: 'random' }
  /** Before the flop, facing a raise: the raiser's chart hands. */
  | { kind: 'raise'; role: RaiserRole; seat: PositionGroup; others: number }
  /** After the flop, facing a bet: the part of the bettor's hands that bets here (on the river, value bets are top pair or better). */
  | { kind: 'bet'; raise: boolean; river: boolean; bluffs: BluffLevel; others: number }
  /** After the flop with nothing to call: the hands each player still in entered the pot with. */
  | { kind: 'entered'; players: number };

/** Where the player acts after the flop: before everyone still in, after everyone, or in between. */
export type ActingOrder = 'first' | 'last' | 'between';

export interface LikelyHands {
  /** One range per opponent the chance to win is measured against. */
  ranges: HandRange[];
  basis: OddsBasis;
  /** After the flop, against everyone still in; before the flop, against the raiser; null otherwise. */
  order: ActingOrder | null;
}

const BLUFF_WEIGHT: Record<BluffLevel, number> = { few: 0.05, some: 0.15, many: 0.35 };

const isAggressive = (type: string): boolean => type === 'bet' || type === 'raise';

/** The button's seat index, found from the blinds the record names. */
function buttonIndex(record: HandRecord): number {
  const count = record.seats.length;
  const smallBlind = record.seats.findIndex((seat) => seat.position === 'sb');
  if (smallBlind < 0) return 0;
  return count === 2 ? smallBlind : (smallBlind - 1 + count) % count;
}

/** The order in which a seat acts after the flop: 1 acts first, the button last. */
function postflopOrderKey(seat: number, button: number, count: number): number {
  const offset = (seat - button + count) % count;
  return offset === 0 ? count : offset;
}

function rangeOfRole(role: PreflopRole, position: PositionGroup): HandRange | null {
  switch (role) {
    case 'opener':
      return rangeOfClasses(openRange(openSeatFor(position)));
    case 'reraiser':
      return rangeOfClasses(RERAISE_HANDS);
    case 'fourBettor':
      return rangeOfClasses(FOUR_BET_HANDS);
    case 'caller':
      return rangeOfClasses(CALL_RAISE_HANDS);
    case 'reraiseCaller':
      return rangeOfClasses(CALL_RERAISE_HANDS);
    case 'limper':
    case 'none':
      return null;
  }
}

/** Each seat's role from the actions before the flop, counting only actions before `beforeIndex`. */
export function preflopRoles(record: HandRecord, beforeIndex: number): PreflopRole[] {
  const roles: PreflopRole[] = record.seats.map(() => 'none');
  let raises = 0;
  record.actions.forEach((action, index) => {
    if (index >= beforeIndex || action.street !== 'preflop' || action.type === 'post') return;
    if (isAggressive(action.type)) {
      raises += 1;
      roles[action.seat] = raises === 1 ? 'opener' : raises === 2 ? 'reraiser' : 'fourBettor';
    } else if (action.type === 'call') {
      if (raises === 0) roles[action.seat] = 'limper';
      else if (raises === 1) roles[action.seat] = 'caller';
      else roles[action.seat] = 'reraiseCaller';
    }
  });
  return roles;
}

const BOARD_CARDS: Record<Exclude<Street, 'preflop'>, number> = { flop: 3, turn: 4, river: 5 };
const POSTFLOP: readonly Exclude<Street, 'preflop'>[] = ['flop', 'turn', 'river'];

/** The rounds after the flop, before `street`, on which `seat` bet or raised, and whether it was a raise. */
function earlierAggression(record: HandRecord, seat: number, street: Street): { street: Exclude<Street, 'preflop'>; raise: boolean }[] {
  const before = POSTFLOP.slice(0, Math.max(0, POSTFLOP.findIndex((round) => round === street)));
  return before.flatMap((round) => {
    const actions = record.actions.filter((action) => action.street === round);
    const own = actions.findIndex((action) => action.seat === seat && isAggressive(action.type));
    if (own < 0) return [];
    return [{ street: round, raise: actions.slice(0, own).some((action) => isAggressive(action.type)) }];
  });
}

export interface LikelyHandsInput {
  record: HandRecord;
  /** Index of the player's action in the record's log. */
  actionIndex: number;
  street: Street;
  /** Community cards at the decision. */
  board: readonly Card[];
  /** Chips the player had to call; 0 when nothing was bet. */
  toCall: number;
  bluffs: BluffLevel;
}

/** The opponents' likely hands at one of the player's decisions. */
export function likelyHands(input: LikelyHandsInput): LikelyHands {
  const { record, actionIndex, street, board, toCall } = input;
  const hero = record.heroSeat;
  const count = record.seats.length;
  const button = buttonIndex(record);
  const key = (seat: number): number => postflopOrderKey(seat, button, count);
  const folded = new Set<number>();
  let aggressor: { seat: number; raise: boolean } | null = null;
  let aggressiveOnStreet = 0;
  for (const [index, action] of record.actions.entries()) {
    if (index >= actionIndex) break;
    if (action.type === 'fold') folded.add(action.seat);
    if (action.street === street && isAggressive(action.type)) {
      aggressiveOnStreet += 1;
      aggressor = { seat: action.seat, raise: aggressiveOnStreet > 1 };
    }
  }
  const roles = preflopRoles(record, street === 'preflop' ? actionIndex : Number.POSITIVE_INFINITY);
  const positionOf = (seat: number): PositionGroup => record.seats[seat]?.position ?? 'early';
  const roleRange = (seat: number): HandRange | null => rangeOfRole(roles[seat] ?? 'none', positionOf(seat));
  const stillIn = Array.from(record.seats.keys()).filter((seat) => seat !== hero && !folded.has(seat));
  const random = (players: number, order: ActingOrder | null): LikelyHands => ({
    ranges: Array.from({ length: Math.max(1, players) }, () => anyTwoCards()),
    basis: { kind: 'random' },
    order,
  });
  const facing = toCall > 0 ? aggressor : null;

  if (street === 'preflop') {
    const raiserRole = facing === null ? 'none' : (roles[facing.seat] ?? 'none');
    if (facing === null || (raiserRole !== 'opener' && raiserRole !== 'reraiser' && raiserRole !== 'fourBettor')) {
      return random(stillIn.length, null);
    }
    // Players who have not answered the raise yet are left out: the chart folds most hands to a raise.
    const others = stillIn.filter((seat) => seat !== facing.seat && roleRange(seat) !== null);
    const raiserRange = rangeOfRole(raiserRole, positionOf(facing.seat)) ?? anyTwoCards();
    return {
      ranges: [raiserRange, ...others.map((seat) => roleRange(seat) ?? anyTwoCards())],
      basis: { kind: 'raise', role: raiserRole, seat: positionOf(facing.seat), others: others.length },
      order: key(hero) < key(facing.seat) ? 'first' : 'last',
    };
  }

  const heroKey = key(hero);
  let order: ActingOrder = 'between';
  if (stillIn.every((seat) => key(seat) > heroKey)) order = 'first';
  else if (stillIn.every((seat) => key(seat) < heroKey)) order = 'last';
  if (stillIn.length === 0) return random(1, order);
  if (facing === null) {
    const allRandom = stillIn.every((seat) => roleRange(seat) === null);
    return {
      ranges: stillIn.map((seat) => roleRange(seat) ?? anyTwoCards()),
      basis: allRandom ? { kind: 'random' } : { kind: 'entered', players: stillIn.length },
      order,
    };
  }
  // The bettor also bet or raised on earlier rounds: each of those bets narrows the hand too.
  let bettorRange = roleRange(facing.seat) ?? anyTwoCards();
  for (const earlier of earlierAggression(record, facing.seat, street)) {
    bettorRange = bettingPart(bettorRange, record.board.slice(0, BOARD_CARDS[earlier.street]), { bluffWeight: BLUFF_WEIGHT[input.bluffs], raise: earlier.raise });
  }
  bettorRange = bettingPart(bettorRange, board, { bluffWeight: BLUFF_WEIGHT[input.bluffs], raise: facing.raise });
  const others = stillIn.filter((seat) => seat !== facing.seat);
  return {
    ranges: [bettorRange, ...others.map((seat) => roleRange(seat) ?? anyTwoCards())],
    basis: { kind: 'bet', raise: facing.raise, river: board.length === 5, bluffs: input.bluffs, others: others.length },
    order,
  };
}
