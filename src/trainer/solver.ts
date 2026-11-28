import { parseCard, type Card, type Rng } from '../core/cards';

/**
 * Precomputed heads-up exercises for the turn and river.
 * The current library grades the final betting decision against an explicit practice model.
 */

export type SolverScenario = 'single-raised' | 'three-bet';
export type FlopLine = 'check-check' | 'check-bet-call' | 'bet-call';
export type SolverStreet = 'turn' | 'river';
export type MoveKind = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';
/** 0 acts first on every street after the flop (the big blind), 1 acts last (the late seat). */
export type Seat = 0 | 1;

export interface SolverStep {
  street: SolverStreet;
  seat: Seat;
  kind: MoveKind;
  /** Chips: what a call adds, the size of a bet, or the total a raise or an all-in reaches on its street. */
  amount: number;
}

export interface SolverChoice {
  kind: MoveKind;
  amount: number;
  /** How often the solver takes this choice with the hand. */
  frequency: number;
  /** Chips the hand expects to end with after this choice; folding is worth zero. */
  value: number;
  /** How often the solver takes this choice with everything the hero can hold here. */
  rangeFrequency: number;
}

export interface SolverQuestion {
  id: string;
  scenario: SolverScenario;
  flopLine: FlopLine;
  seat: Seat;
  street: SolverStreet;
  board: Card[];
  hand: [Card, Card];
  /** Everything in the middle at the moment of the decision. */
  pot: number;
  /** What the hero still has behind. */
  stack: number;
  toCall: number;
  /** The betting since the turn card came. */
  history: SolverStep[];
  choices: SolverChoice[];
  /** The share of the pot the hand takes against what the opponent can hold, if nobody bets again; a tie counts as half. */
  equity: number;
}

export interface SolverLibrary {
  bigBlind: number;
  /** A choice counts as right when it costs at most this share of the pot. */
  tolerance: number;
  questions: SolverQuestion[];
}

export interface SolverVerdict {
  correct: boolean;
  /** Chips the choice gives up against the best one. */
  cost: number;
  /** Index of the solver's own move, see `solverMove`. */
  best: number;
}

const LIBRARY_VERSION = 1;
const SCENARIOS: readonly SolverScenario[] = ['single-raised', 'three-bet'];
const FLOP_LINES: readonly FlopLine[] = ['check-check', 'check-bet-call', 'bet-call'];
const STREETS: readonly SolverStreet[] = ['turn', 'river'];
const MOVE_KINDS: readonly MoveKind[] = ['fold', 'check', 'call', 'bet', 'raise', 'allin'];
const SEATS: readonly Seat[] = [0, 1];
const BOARD_SIZE: Record<SolverStreet, number> = { turn: 4, river: 5 };

type Raw = Record<string, unknown>;

const isRecord = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

function fail(where: string, problem: string): never {
  throw new Error(`solver library, ${where}: ${problem}`);
}

function oneOf<Item extends string | number>(value: unknown, allowed: readonly Item[], where: string, name: string): Item {
  const found = allowed.find((item) => item === value);
  return found ?? fail(where, `${name} is ${JSON.stringify(value)}`);
}

function amount(value: unknown, where: string, name: string, lowest: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < lowest) fail(where, `${name} is ${JSON.stringify(value)}`);
  return value;
}

function share(value: unknown, where: string, name: string): number {
  const parsed = amount(value, where, name, 0);
  return parsed <= 1 ? parsed : fail(where, `${name} is above one`);
}

function list(value: unknown, where: string, name: string): unknown[] {
  return Array.isArray(value) ? value : fail(where, `${name} is not a list`);
}

function record(value: unknown, where: string, name: string): Raw {
  return isRecord(value) ? value : fail(where, `${name} is not an object`);
}

function card(value: unknown, where: string): Card {
  if (typeof value !== 'string') fail(where, `a card is ${JSON.stringify(value)}`);
  try {
    return parseCard(value);
  } catch {
    return fail(where, `"${value}" is not a card`);
  }
}

function parseStep(value: unknown, where: string): SolverStep {
  const raw = record(value, where, 'a step of the betting');
  return {
    street: oneOf(raw.street, STREETS, where, 'the street of a step'),
    seat: oneOf(raw.seat, SEATS, where, 'the seat of a step'),
    kind: oneOf(raw.kind, MOVE_KINDS, where, 'the move of a step'),
    amount: amount(raw.amount, where, 'the amount of a step', 0),
  };
}

function parseChoice(value: unknown, where: string): SolverChoice {
  const raw = record(value, where, 'a choice');
  const worth = raw.value;
  if (typeof worth !== 'number' || !Number.isFinite(worth)) fail(where, `the value of a choice is ${JSON.stringify(worth)}`);
  return {
    kind: oneOf(raw.kind, MOVE_KINDS, where, 'the move of a choice'),
    amount: amount(raw.amount, where, 'the amount of a choice', 0),
    frequency: raw.frequency === undefined ? 0 : share(raw.frequency, where, 'the frequency of a choice'),
    value: worth,
    rangeFrequency: raw.rangeFrequency === undefined ? 0 : share(raw.rangeFrequency, where, 'the range frequency of a choice'),
  };
}

function parseQuestion(value: unknown, index: number): SolverQuestion {
  const raw = record(value, `question ${String(index)}`, 'it');
  const id = raw.id;
  if (typeof id !== 'string' || id.length === 0) fail(`question ${String(index)}`, 'it has no id');
  const where = `question ${id}`;

  const street = oneOf(raw.street, STREETS, where, 'the street');
  const board = list(raw.board, where, 'the board').map((entry) => card(entry, where));
  const hand = list(raw.hand, where, 'the hand').map((entry) => card(entry, where));
  const [first, second] = hand;
  if (hand.length !== 2 || first === undefined || second === undefined) fail(where, 'the hand is not two cards');
  if (board.length !== BOARD_SIZE[street]) fail(where, `the board has ${String(board.length)} cards on the ${street}`);
  if (new Set([...board, ...hand]).size !== board.length + hand.length) fail(where, 'a card appears twice');

  const choices = list(raw.choices, where, 'the choices').map((entry) => parseChoice(entry, where));
  if (choices.length < 2) fail(where, 'there is nothing to choose between');
  if (new Set(choices.map((choice) => choice.kind)).size !== choices.length) fail(where, 'a move is offered twice');

  return {
    id,
    scenario: oneOf(raw.scenario, SCENARIOS, where, 'the scenario'),
    flopLine: oneOf(raw.flopLine, FLOP_LINES, where, 'the flop line'),
    seat: oneOf(raw.seat, SEATS, where, 'the seat'),
    street,
    board,
    hand: [first, second],
    pot: amount(raw.pot, where, 'the pot', 1),
    stack: amount(raw.stack, where, 'the stack', 0),
    toCall: amount(raw.toCall, where, 'the amount to call', 0),
    history: list(raw.history, where, 'the betting').map((entry) => parseStep(entry, where)),
    choices,
    equity: share(raw.equity, where, 'the equity'),
  };
}

/** Reads the file of solved questions. Throws with the place and the problem when anything in it is unusable. */
export function parseSolverLibrary(value: unknown): SolverLibrary {
  const raw = record(value, 'the file', 'it');
  if (raw.version !== LIBRARY_VERSION) fail('the file', `version is ${JSON.stringify(raw.version)}`);
  const questions = list(raw.questions, 'the file', 'the list of questions').map(parseQuestion);
  if (questions.length === 0) fail('the file', 'it holds no questions');
  if (new Set(questions.map((question) => question.id)).size !== questions.length) fail('the file', 'two questions share an id');
  return {
    bigBlind: amount(raw.bigBlind, 'the file', 'the big blind', 1),
    tolerance: share(raw.tolerance, 'the file', 'the tolerance'),
    questions,
  };
}

/** Chips each choice gives up against the best one, in the order of the choices. */
export function choiceCosts(question: SolverQuestion): number[] {
  const best = Math.max(...question.choices.map((choice) => choice.value));
  return question.choices.map((choice) => best - choice.value);
}

/**
 * The move to show as the solver's answer: of the choices that cost next to nothing, the one it
 * makes most often with the hand. When the solver mixes two moves their values are equal up to
 * noise, so the higher value alone would often point at the rarer one.
 */
export function solverMove(library: SolverLibrary, question: SolverQuestion): number {
  const costs = choiceCosts(question);
  const allowed = library.tolerance * question.pot;
  let move = costs.indexOf(0);
  question.choices.forEach((choice, index) => {
    const cost = costs[index] ?? Infinity;
    const usedMore = choice.frequency > (question.choices[move]?.frequency ?? 0);
    if (cost <= allowed && usedMore) move = index;
  });
  return move;
}

export function gradeChoice(library: SolverLibrary, question: SolverQuestion, chosen: number): SolverVerdict {
  const cost = choiceCosts(question)[chosen];
  if (cost === undefined) throw new Error(`question ${question.id} has no choice ${String(chosen)}`);
  return { correct: cost <= library.tolerance * question.pot, cost, best: solverMove(library, question) };
}

const RAISES: readonly MoveKind[] = ['bet', 'raise', 'allin'];

/** The topic a question trains: the street, and whether the hero acts unbet, faces a bet or faces a raise. */
export function topicOf(question: SolverQuestion): string {
  const raises = question.history.filter((step) => step.street === question.street && RAISES.includes(step.kind)).length;
  const facing = ['open', 'bet'][raises] ?? 'raise';
  return `${question.street}:${facing}`;
}

export interface PickOptions {
  /** A topic to stay on; ignored when the library has no question on it. */
  topic?: string;
  /** The question just asked, not to be repeated when there is another to ask. */
  after?: string;
}

export function pickSolverQuestion(library: SolverLibrary, rng: Rng, options: PickOptions = {}): SolverQuestion {
  const onTopic = library.questions.filter((question) => topicOf(question) === options.topic);
  const pool = onTopic.length > 0 ? onTopic : library.questions;
  const fresh = pool.filter((question) => question.id !== options.after);
  const candidates = fresh.length > 0 ? fresh : pool;
  const picked = candidates[Math.floor(rng() * candidates.length)];
  if (picked === undefined) throw new Error('the solver library holds no questions');
  return picked;
}
