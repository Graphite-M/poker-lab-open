import { DECK_SIZE, type Card } from '../core/cards';
import type { PositionGroup } from '../core/positions';
import type { Hand, LoggedAction } from './engine';

export interface RecordedSeat {
  name: string;
  position: PositionGroup;
  startStack: number;
}

/**
 * One finished hand from the hero's point of view.
 * Sparring hands and imported hand histories share this shape, so the
 * analyser has a single format to read.
 */
export interface HandRecord {
  id: string;
  source: 'sparring' | 'import';
  /** Milliseconds since the Unix epoch. */
  playedAt: number;
  smallBlind: number;
  bigBlind: number;
  seats: RecordedSeat[];
  heroSeat: number;
  heroCards: [Card, Card];
  board: Card[];
  actions: LoggedAction[];
  /** Chips the hero won or lost. */
  heroNet: number;
  wentToShowdown: boolean;
  /**
   * The cards each seat turned over at the showdown; null for a seat that did not show.
   * Absent in hands saved before the lab recorded them.
   */
  revealed?: ([Card, Card] | null)[];
  /** Chips every seat won or lost, by seat. Absent in hands saved before the lab recorded them. */
  nets?: number[];
}

export function recordHand(hand: Hand, heroSeat: number, id: string, playedAt: number): HandRecord {
  if (!hand.finished) throw new Error('Only a finished hand can be recorded');
  const hero = hand.seats[heroSeat];
  if (hero === undefined) throw new Error('The hero seat is outside the table');
  return {
    id,
    source: 'sparring',
    playedAt,
    smallBlind: hand.smallBlind,
    bigBlind: hand.bigBlind,
    seats: hand.seats.map((seat) => ({ name: seat.name, position: seat.position, startStack: seat.startStack })),
    heroSeat,
    heroCards: [hero.hole[0], hero.hole[1]],
    board: [...hand.board],
    actions: hand.log.map((action) => ({ ...action })),
    heroNet: hand.net(heroSeat),
    wentToShowdown: hand.wentToShowdown,
    revealed: hand.seats.map((seat) => (hand.wentToShowdown && !seat.folded ? [seat.hole[0], seat.hole[1]] : null)),
    nets: Array.from(hand.seats.keys(), (seat) => hand.net(seat)),
  };
}

const POSITIONS: readonly string[] = ['early', 'middle', 'late', 'sb', 'bb'];
const STREETS: readonly string[] = ['preflop', 'flop', 'turn', 'river'];
const ACTION_TYPES: readonly string[] = ['post', 'fold', 'check', 'call', 'bet', 'raise'];
const BOARD_SIZE = 5;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isAmount = (value: unknown): value is number => isFiniteNumber(value) && value >= 0;
const isCard = (value: unknown): value is Card => isFiniteNumber(value) && Number.isInteger(value) && value >= 0 && value < DECK_SIZE;
const isSeatIndex = (value: unknown, seats: number): boolean =>
  isFiniteNumber(value) && Number.isInteger(value) && value >= 0 && value < seats;

const isRecordedSeat = (value: unknown): boolean =>
  isObject(value) &&
  typeof value.name === 'string' &&
  typeof value.position === 'string' &&
  POSITIONS.includes(value.position) &&
  isAmount(value.startStack);

const isRevealed = (value: unknown, seats: number): boolean =>
  Array.isArray(value) &&
  value.length === seats &&
  value.every((cards) => cards === null || (Array.isArray(cards) && cards.length === 2 && cards.every(isCard)));

const isLoggedAction = (value: unknown, seats: number): boolean =>
  isObject(value) &&
  typeof value.street === 'string' &&
  STREETS.includes(value.street) &&
  typeof value.type === 'string' &&
  ACTION_TYPES.includes(value.type) &&
  isSeatIndex(value.seat, seats) &&
  isAmount(value.amount) &&
  isAmount(value.to);

/**
 * Checks every field the analyser relies on. Stored rows and imported backups come from
 * outside the program, and one damaged row must not be able to break the analysis screen.
 */
export function isHandRecord(value: unknown): value is HandRecord {
  if (!isObject(value)) return false;
  const { seats, heroCards, board, actions } = value;
  if (typeof value.id !== 'string' || value.id === '') return false;
  if (value.source !== 'sparring' && value.source !== 'import') return false;
  if (!isFiniteNumber(value.playedAt) || !isFiniteNumber(value.heroNet) || typeof value.wentToShowdown !== 'boolean') {
    return false;
  }
  if (!isAmount(value.smallBlind) || !isAmount(value.bigBlind) || value.bigBlind <= 0) return false;
  if (!Array.isArray(seats) || seats.length < 2 || !seats.every(isRecordedSeat)) return false;
  if (!isSeatIndex(value.heroSeat, seats.length)) return false;
  if (value.revealed !== undefined && !isRevealed(value.revealed, seats.length)) return false;
  const { nets } = value;
  if (nets !== undefined && !(Array.isArray(nets) && nets.length === seats.length && nets.every(isFiniteNumber))) {
    return false;
  }
  if (!Array.isArray(heroCards) || heroCards.length !== 2 || !Array.isArray(board) || board.length > BOARD_SIZE) {
    return false;
  }
  const cards: unknown[] = [...heroCards, ...board];
  if (!cards.every(isCard) || new Set(cards).size !== cards.length) return false;
  return Array.isArray(actions) && actions.every((action) => isLoggedAction(action, seats.length));
}
