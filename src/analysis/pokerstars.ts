import type { Card } from '../core/cards';
import { parseCard } from '../core/cards';
import { positionGroup } from '../core/positions';
import type { LoggedAction, Street } from '../game/engine';
import type { HandRecord, RecordedSeat } from '../game/record';

/** Why a hand in the file did not become a record. */
export type SkipReason =
  | 'notHoldem'
  | 'noHeroCards'
  | 'tooFewPlayers'
  | 'emptyButton'
  | 'noTable'
  | 'noBlinds'
  | 'unreadableAmount'
  | 'runTwice'
  | 'chipsMismatch'
  | 'malformed';

export interface SkippedHand {
  reason: SkipReason;
  /** First line of the hand, at most 120 characters. */
  excerpt: string;
}

export interface ImportResult {
  records: HandRecord[];
  skipped: SkippedHand[];
}

/**
 * A hand starts with the room's header, or with the neutral play-chip header of the same text format
 * ("Play Chips Hand #…", "Synthetic Demo Hand #…"), whose amounts are whole chips with no currency.
 */
const HEADER_PATTERN = /^(?:PokerStars (?:Zoom |Home Game )?(?:Hand|Game)|(Play Chips|Synthetic Demo) Hand) #(\d+)/;
// The client does not pad the hour: a hand played at night reads "2016/03/01 1:29:41".
const DATE_PATTERN = /(\d{4})\/(\d{2})\/(\d{2}) (\d{1,2}):(\d{2}):(\d{2})/;
const BLINDS_PATTERN = /\(([^()/]+)\/([^()/]+)\)/;
const TABLE_PATTERN = /^Table .*Seat #(\d+) is the button/;
// Tournament seat lines may add a bounty after the stack: "(1500 in chips, $4.50 bounty)".
const SEAT_PATTERN = /^Seat (\d+): (.+) \(([^()]+?) in chips(?:, [^()]*)?\)(.*)$/;
const DEALT_PATTERN = /^Dealt to (.+) \[(\S+) (\S+)\]$/;
const STREET_PATTERN = /^\*\*\* (FLOP|TURN|RIVER) \*\*\*.*\[([^[\]]+)\]\s*$/;
const COLLECTED_PATTERN = /^(.+) collected (\S+) from (?:main |side )?pot/;
const UNCALLED_PATTERN = /^Uncalled bet \((\S+)\) returned to (.+)$/;
const ANTE_PATTERN = /^posts the ante (\S+)/;
const RAISE_PATTERN = /^raises (\S+) to (\S+)/;
const SHOWS_PATTERN = /^shows \[(\S+) (\S+)\]/;
const BOTH_BLINDS_PATTERN = /^posts small & big blinds (\S+)/;
// The summary repeats shown hands and adds the ones that were mucked at the showdown.
const SUMMARY_CARDS_PATTERN = /^Seat (\d+): .* (?:showed|mucked) \[(\S+) (\S+)\]/;
const RAKE_PATTERN = /^Total pot .*\| Rake (\S+)/;
// A board dealt twice has no single result per street; such hands are left out.
const RUN_TWICE_PATTERN = /^\*\*\* (?:FIRST|SECOND) /;
const BYTE_ORDER_MARK = /^\uFEFF/;

const NO_LIMIT_HOLDEM = "Hold'em No Limit";
const SUMMARY_MARKER = '*** SUMMARY ***';
const SHOWDOWN_MARKER = '*** SHOW DOWN ***';
const EXCERPT_LENGTH = 120;

const STREETS: Record<string, Street> = { FLOP: 'flop', TURN: 'turn', RIVER: 'river' };

/** Actions that move chips in by one amount token and add it to the street commitment. */
const PAYING_ACTIONS: { pattern: RegExp; type: LoggedAction['type'] }[] = [
  { pattern: /^posts (?:small blind|big blind) (\S+)/, type: 'post' },
  { pattern: /^calls (\S+)/, type: 'call' },
  { pattern: /^bets (\S+)/, type: 'bet' },
];

/** Thrown for hands that are valid text but cannot become a record. */
class HandSkip extends Error {
  readonly reason: SkipReason;

  constructor(reason: SkipReason) {
    super(reason);
    this.reason = reason;
  }
}

interface Header {
  handNumber: string;
  /** The record's id prefix: "ps" for the room's histories, "chips" for play-chip ones, "demo" for the synthetic demo. */
  idPrefix: 'ps' | 'chips' | 'demo';
  /** Amounts are whole chips: a tournament, or a play-chip history. */
  tournament: boolean;
  smallBlind: number;
  bigBlind: number;
  playedAt: number;
}

interface TableSeat {
  number: number;
  name: string;
  startStack: number;
  /** The seat line says the player is sitting out or out of the hand. */
  away: boolean;
}

interface ParsedAction {
  type: LoggedAction['type'];
  amount: number;
  to: number;
}

interface Replay {
  actions: LoggedAction[];
  board: Card[];
}

/** Cash money is converted to cents; tournament amounts are already whole chips. */
function toChips(text: string, tournament: boolean): number {
  const value = Number.parseFloat(text.replace(/[^\d.]/g, ''));
  if (Number.isNaN(value)) throw new HandSkip('unreadableAmount');
  return Math.round(tournament ? value : value * 100);
}

function splitHands(text: string): string[][] {
  const hands: string[][] = [];
  let current: string[] | null = null;
  for (const line of text.replace(BYTE_ORDER_MARK, '').split(/\r\n|\r|\n/)) {
    if (HEADER_PATTERN.test(line)) {
      current = [line];
      hands.push(current);
    } else if (current !== null) {
      current.push(line);
    }
  }
  return hands;
}

/** The stakes of a capped game read "$1/$2 - $40 Cap - USD": only the first word after the slash is the blind. */
const firstWord = (text: string): string => text.trim().split(/\s+/)[0] ?? '';

function parsePlayedAt(line: string): number {
  const match = DATE_PATTERN.exec(line);
  if (match === null) return 0;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

function parseHeader(line: string): Header {
  const header = HEADER_PATTERN.exec(line);
  const handNumber = header?.[2];
  if (header === null || handNumber === undefined) throw new HandSkip('malformed');
  if (!line.includes(NO_LIMIT_HOLDEM)) throw new HandSkip('notHoldem');
  const blinds = BLINDS_PATTERN.exec(line);
  if (blinds === null) throw new HandSkip('noBlinds');
  const neutral = header[1];
  const tournament = neutral !== undefined || /Tournament #\d+/.test(line);
  return {
    handNumber,
    idPrefix: neutral === undefined ? 'ps' : neutral === 'Play Chips' ? 'chips' : 'demo',
    tournament,
    smallBlind: toChips(firstWord(blinds[1] ?? ''), tournament),
    bigBlind: toChips(firstWord(blinds[2] ?? ''), tournament),
    playedAt: parsePlayedAt(line),
  };
}

function parseButtonSeatNumber(lines: string[]): number {
  for (const line of lines) {
    const match = TABLE_PATTERN.exec(line);
    if (match !== null) return Number(match[1]);
  }
  throw new HandSkip('noTable');
}

const AWAY_MARKERS = ['sitting out', 'out of hand'];

/**
 * Seats in ascending seat-number order, without players who were not dealt in.
 * A player marked as away is left out of a cash hand, but in a tournament the same player still
 * posts blinds and antes and is folded by the client, so a seat that acts stays in.
 */
function parseSeats(setup: string[], body: string[], tournament: boolean): TableSeat[] {
  const seats: TableSeat[] = [];
  for (const line of setup) {
    const match = SEAT_PATTERN.exec(line);
    if (match === null) continue;
    seats.push({
      number: Number(match[1]),
      name: match[2] ?? '',
      startStack: toChips(match[3] ?? '', tournament),
      away: AWAY_MARKERS.some((marker) => (match[4] ?? '').includes(marker)),
    });
  }
  const acts = (seat: TableSeat): boolean => body.some((line) => line.startsWith(`${seat.name}: `) && !SEAT_PATTERN.test(line));
  return seats.filter((seat) => !seat.away || acts(seat)).sort((a, b) => a.number - b.number);
}

function parseHero(lines: string[], seats: TableSeat[]): { heroSeat: number; heroCards: [Card, Card] } {
  for (const line of lines) {
    const match = DEALT_PATTERN.exec(line);
    if (match === null) continue;
    const heroSeat = seats.findIndex((seat) => seat.name === match[1]);
    if (heroSeat >= 0) {
      return { heroSeat, heroCards: [parseCard(match[2] ?? ''), parseCard(match[3] ?? '')] };
    }
  }
  throw new HandSkip('noHeroCards');
}

function parseAction(text: string, committed: number, header: Header): ParsedAction | null {
  const { tournament } = header;
  // A returning player posts both blinds at once: the small one is dead, only the big one is a bet.
  const bothBlinds = BOTH_BLINDS_PATTERN.exec(text);
  if (bothBlinds !== null) {
    const amount = toChips(bothBlinds[1] ?? '', tournament);
    return { type: 'post', amount, to: committed + Math.min(amount, header.bigBlind) };
  }
  const raise = RAISE_PATTERN.exec(text);
  if (raise !== null) {
    const to = toChips(raise[2] ?? '', tournament);
    return { type: 'raise', amount: to - committed, to };
  }
  // The ante goes straight into the pot and never counts toward the street commitment.
  const ante = ANTE_PATTERN.exec(text);
  if (ante !== null) return { type: 'post', amount: toChips(ante[1] ?? '', tournament), to: committed };
  for (const { pattern, type } of PAYING_ACTIONS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const amount = toChips(match[1] ?? '', tournament);
    return { type, amount, to: committed + amount };
  }
  if (/^folds/.test(text)) return { type: 'fold', amount: 0, to: committed };
  if (/^checks/.test(text)) return { type: 'check', amount: 0, to: committed };
  return null;
}

interface NamedSeat {
  name: string;
  index: number;
}

/** Names may contain ": ", so the longest name must win when matching a line prefix. */
function seatsLongestNameFirst(seats: TableSeat[]): NamedSeat[] {
  return seats.map((seat, index) => ({ name: seat.name, index })).sort((a, b) => b.name.length - a.name.length);
}

/** Splits "Name: rest of the line" into the seat and the rest, or null when no seat starts the line. */
function splitActorLine(line: string, names: NamedSeat[]): { seat: number; rest: string } | null {
  const actor = names.find((entry) => line.startsWith(`${entry.name}: `));
  return actor === undefined ? null : { seat: actor.index, rest: line.slice(actor.name.length + 2) };
}

/**
 * The cards each seat turned over, by seat; null for seats that never showed.
 * Hands shown during play come from the body, hands mucked at the showdown from the summary.
 */
function parseRevealed(body: string[], summary: string[], seats: TableSeat[]): ([Card, Card] | null)[] {
  const names = seatsLongestNameFirst(seats);
  const revealed: ([Card, Card] | null)[] = seats.map(() => null);
  for (const line of body) {
    const actorLine = splitActorLine(line, names);
    const shown = actorLine === null ? null : SHOWS_PATTERN.exec(actorLine.rest);
    if (actorLine === null || shown === null) continue;
    revealed[actorLine.seat] = [parseCard(shown[1] ?? ''), parseCard(shown[2] ?? '')];
  }
  for (const line of summary) {
    const listed = SUMMARY_CARDS_PATTERN.exec(line);
    const seat = listed === null ? -1 : seats.findIndex((entry) => entry.number === Number(listed[1]));
    if (listed === null || seat < 0) continue;
    revealed[seat] ??= [parseCard(listed[2] ?? ''), parseCard(listed[3] ?? '')];
  }
  return revealed;
}

function replayActions(lines: string[], seats: TableSeat[], header: Header): Replay {
  const names = seatsLongestNameFirst(seats);
  const committed = seats.map(() => 0);
  const actions: LoggedAction[] = [];
  const board: Card[] = [];
  let street: Street = 'preflop';

  for (const line of lines) {
    const streetMatch = STREET_PATTERN.exec(line);
    if (streetMatch !== null) {
      street = STREETS[streetMatch[1] ?? ''] ?? street;
      board.push(...(streetMatch[2] ?? '').split(' ').map(parseCard));
      committed.fill(0);
      continue;
    }
    const actorLine = splitActorLine(line, names);
    if (actorLine === null) continue;
    const parsed = parseAction(actorLine.rest, committed[actorLine.seat] ?? 0, header);
    if (parsed === null) continue;
    committed[actorLine.seat] = parsed.to;
    actions.push({ street, seat: actorLine.seat, ...parsed });
  }
  return { actions, board };
}

/** Chips each seat took back from the pot: collected winnings plus any uncalled bet. */
function chipsReceived(lines: string[], seats: TableSeat[], tournament: boolean): number[] {
  const received = seats.map(() => 0);
  const credit = (name: string | undefined, amount: string | undefined): void => {
    const seat = seats.findIndex((entry) => entry.name === name);
    if (seat >= 0) received[seat] = (received[seat] ?? 0) + toChips(amount ?? '', tournament);
  };
  for (const line of lines) {
    const collected = COLLECTED_PATTERN.exec(line);
    if (collected !== null) {
      credit(collected[1], collected[2]);
      continue;
    }
    const uncalled = UNCALLED_PATTERN.exec(line);
    if (uncalled !== null) credit(uncalled[2], uncalled[1]);
  }
  return received;
}

/**
 * The part of the last raise that nobody matched, and who made it. The client returns it with an
 * "Uncalled bet" line, but histories from around 2011 leave that line out.
 */
function unmatchedBet(actions: readonly LoggedAction[], seats: number): { seat: number; amount: number } | null {
  const lastStreet = actions.at(-1)?.street;
  const committed = Array<number>(seats).fill(0);
  for (const action of actions) {
    if (action.street === lastStreet) committed[action.seat] = Math.max(committed[action.seat] ?? 0, action.to);
  }
  const highest = Math.max(...committed);
  const seat = committed.indexOf(highest);
  const next = Math.max(0, ...committed.map((amount, index) => (index === seat ? 0 : amount)));
  return highest > next ? { seat, amount: highest - next } : null;
}

function parseHand(rawLines: string[]): HandRecord {
  const lines = rawLines.map((line) => line.trimEnd());
  const header = parseHeader(lines[0] ?? '');
  const summaryIndex = lines.indexOf(SUMMARY_MARKER);
  const body = summaryIndex < 0 ? lines : lines.slice(0, summaryIndex);
  const summary = summaryIndex < 0 ? [] : lines.slice(summaryIndex + 1);
  const firstMarkerIndex = body.findIndex((line) => line.startsWith('*** '));
  const setup = firstMarkerIndex < 0 ? body : body.slice(0, firstMarkerIndex);
  if (body.some((line) => RUN_TWICE_PATTERN.test(line))) throw new HandSkip('runTwice');

  const tableSeats = parseSeats(setup, body, header.tournament);
  if (tableSeats.length < 2) throw new HandSkip('tooFewPlayers');
  const buttonSeatNumber = parseButtonSeatNumber(setup);
  const buttonIndex = tableSeats.findIndex((seat) => seat.number === buttonSeatNumber);
  if (buttonIndex < 0) throw new HandSkip('emptyButton');
  const { heroSeat, heroCards } = parseHero(body, tableSeats);

  const count = tableSeats.length;
  const seats: RecordedSeat[] = tableSeats.map((seat, index) => ({
    name: seat.name,
    position: positionGroup((index - buttonIndex + count) % count, count),
    startStack: seat.startStack,
  }));
  const { actions, board } = replayActions(body, tableSeats, header);
  const nets = chipsReceived(body, tableSeats, header.tournament);
  for (const action of actions) nets[action.seat] = (nets[action.seat] ?? 0) - action.amount;

  // What the players lost between them is the rake. Anything else means a line was misread,
  // and a hand with wrong results is worse than a hand left out.
  const rake = summary.map((line) => RAKE_PATTERN.exec(line)?.[1]).find((amount) => amount !== undefined);
  if (rake !== undefined) {
    const missing = -toChips(rake, header.tournament) - nets.reduce((sum, net) => sum + net, 0);
    if (missing !== 0) {
      // The only gap that has an innocent reason is an uncalled bet the history did not return.
      const unmatched = unmatchedBet(actions, tableSeats.length);
      const returned = body.some((line) => UNCALLED_PATTERN.test(line));
      if (returned || unmatched === null || unmatched.amount !== missing) throw new HandSkip('chipsMismatch');
      nets[unmatched.seat] = (nets[unmatched.seat] ?? 0) + missing;
    }
  }

  return {
    id: `${header.idPrefix}-${header.handNumber}`,
    source: 'import',
    playedAt: header.playedAt,
    smallBlind: header.smallBlind,
    bigBlind: header.bigBlind,
    seats,
    heroSeat,
    heroCards,
    board,
    actions,
    heroNet: nets[heroSeat] ?? 0,
    wentToShowdown: body.includes(SHOWDOWN_MARKER),
    revealed: parseRevealed(body, summary, tableSeats),
    nets,
  };
}

/** Converts hand history text (the room's format or its neutral play-chip variant) into records. Never throws; unreadable hands are reported as skipped. */
export function parsePokerStars(text: string): ImportResult {
  const records: HandRecord[] = [];
  const skipped: SkippedHand[] = [];
  for (const lines of splitHands(text)) {
    try {
      records.push(parseHand(lines));
    } catch (error) {
      skipped.push({
        reason: error instanceof HandSkip ? error.reason : 'malformed',
        excerpt: (lines[0] ?? '').slice(0, EXCERPT_LENGTH),
      });
    }
  }
  return { records, skipped };
}
