import type { LeakId } from '../analysis/analyze';
import type { ImportSummary, SkipCause } from '../analysis/importHands';
import type { HeroDecision } from '../analysis/replay';
import { RANK_SYMBOLS, rankOf, suitOf, type Card } from '../core/cards';
import type { HandCategory } from '../core/evaluate';
import type { MadeHand } from '../core/madeHand';
import type { PositionGroup } from '../core/positions';
import type { OpenSeat, PreflopSituation } from '../core/schema';
import type { StyleId } from '../game/bots';
import type { ActionType, LoggedAction, Street } from '../game/engine';
import type { LoadFailure } from '../storage/solverLibrary';
import type { DrillId, PostflopQuestion, PriceQuestion, Question } from '../trainer/drills';
import type { FlopLine, MoveKind, Seat, SolverQuestion, SolverScenario, SolverStep, SolverStreet } from '../trainer/solver';

/** Every visible UI string in plain English. Core logic modules stay language-free. */

export const CHIPS_PER_BB = 10;

/** The product's boundary, shown on the first open and wherever hand histories are imported. */
export const PLAY_CHIPS_LINE = 'Play chips only. Study finished hands only — never use during real games.';

export const POSITION_NAME: Record<PositionGroup, string> = {
  early: 'Early',
  middle: 'Middle',
  late: 'Late',
  sb: 'Small Blind',
  bb: 'Big Blind',
};

export const SEAT_NAME: Record<OpenSeat, string> = { early: 'Early', middle: 'Middle', late: 'Late' };

export const STREET_NAME: Record<Street, string> = {
  preflop: 'Before Flop',
  flop: 'Flop',
  turn: 'Turn',
  river: 'River',
};

type AnyAction = ActionType | 'post';

export const ACTION_NOUN: Record<AnyAction, string> = {
  fold: 'fold',
  check: 'check',
  call: 'call',
  bet: 'bet',
  raise: 'raise',
  post: 'blind',
};

export const ACTION_LABEL: Record<ActionType, string> = {
  fold: 'Fold',
  check: 'Check',
  call: 'Call',
  bet: 'Bet',
  raise: 'Raise',
};

export const MADE_NAME: Record<MadeHand, string> = {
  strong: 'Two pair or better',
  topPair: 'Top pair',
  weakPair: 'Weak pair',
  draw: 'Flush or straight draw',
  nothing: 'Nothing',
};

export const WEAK_PAIR_BET_LIMIT = 'one third of the pot before the bet';

export const MADE_RULE: Record<MadeHand, string> = {
  strong: 'Bet around 2/3 of the pot on every round. Raise when facing a bet.',
  topPair:
    'Bet two rounds at most. Fold to bets larger than the pot. Against a raise, fold unless calling ends betting and the call costs at most one third of the pot after calling.',
  weakPair: `Do not bet. Call only if the bet is at most ${WEAK_PAIR_BET_LIMIT}.`,
  draw: 'Compare your draw odds to the call price. Call when your draw odds are higher. With 8+ improving cards, call bets up to 3/4 of the pot.',
  nothing: 'Check, and fold to any bet.',
};

export const CATEGORY_NAME: Record<HandCategory, string> = {
  0: 'High card',
  1: 'One pair',
  2: 'Two pair',
  3: 'Three of a kind',
  4: 'Straight',
  5: 'Flush',
  6: 'Full house',
  7: 'Four of a kind',
  8: 'Straight flush',
};

/** Names of the preset table agents by style. */
export const AGENT_NAME: Record<StyleId, string> = {
  station: 'Loose Caller',
  rock: 'Cautious',
  maniac: 'Aggressive',
  solid: 'Balanced',
};

export const DRILL_NAME: Record<DrillId, string> = {
  preflop: 'Before Flop',
  postflop: 'After Flop',
  price: 'Call Price',
  ranking: 'Winning Hand',
  solver: 'Turn & River Coach',
};

export const LEAK_TITLE: Record<LeakId, string> = {
  limp: 'Calling the blind instead of raising',
  looseOpen: 'Raising weak starting hands',
  missedOpen: 'Folding playable starting hands',
  looseCall: 'Calling raises with weak hands',
  missedReraise: 'Just calling with top hands instead of re-raising',
  looseReraise: 'Re-raising with weak hands',
  tightFold: 'Folding playable hands against a raise',
  bluff: 'Betting with no pair or draw',
  thinBet: 'Betting a weak pair',
  passive: 'Checking instead of betting strong hands',
  callTopPair: 'Calling oversized bets with top pair',
  callWeakPair: 'Calling large bets with a weak pair',
  callDraw: 'Chasing draws when the call price is too high',
  callNothing: 'Calling bets with nothing',
  overfold: 'Folding hands strong enough to continue',
};

/** One plain rule per kind of mistake, for the study plan: what to do instead. */
export const LEAK_RULE: Record<LeakId, string> = {
  limp: 'With no raise yet, raise the hands in the starting-hand chart for your seat and fold the rest; do not just call the blind.',
  looseOpen: 'Raise first only with the hands in the starting-hand chart for your seat.',
  missedOpen: 'Raise every hand in the starting-hand chart for your seat when nobody has raised yet.',
  looseCall: 'Against a raise, call only with a pair of jacks or tens, ace-queen, ace-jack same suit or king-queen same suit.',
  missedReraise: 'Against a raise, re-raise with a pair of aces, kings or queens or with ace-king instead of just calling.',
  looseReraise: 'Re-raise only with a pair of aces, kings or queens or with ace-king.',
  tightFold: 'Against a raise, keep playing a pair of tens or better, ace-king, ace-queen, ace-jack same suit and king-queen same suit.',
  bluff: 'After the flop, bet only with a pair or better.',
  thinBet: 'With a weak pair, check; with top pair, bet two rounds at most.',
  passive: 'With top pair, bet about two thirds of the pot on two rounds; with two pair or better, on every round.',
  callTopPair: 'With top pair, call bets up to the size of the pot. Against a raise, fold unless calling ends betting and the call price is at most one third of the pot after calling.',
  callWeakPair: `With a weak pair, call only if the bet is at most ${WEAK_PAIR_BET_LIMIT}.`,
  callDraw: 'With a draw, call only when your chance to win beats the call price.',
  callNothing: 'With nothing after the flop, fold to a bet.',
  overfold: 'Keep playing strong hands, and pairs or good draws when the bet is within the plan\'s size limits.',
};

/** Rank names by rank index, from the two up to the ace. */
export const RANK_WORDS: readonly string[] = [
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
  'nine', 'ten', 'jack', 'queen', 'king', 'ace',
];
/** Plural rank names by rank index: "pair of sixes". */
export const RANK_PLURALS: readonly string[] = [
  'twos', 'threes', 'fours', 'fives', 'sixes', 'sevens', 'eights',
  'nines', 'tens', 'jacks', 'queens', 'kings', 'aces',
];
export const SUIT_WORDS: readonly string[] = ['spades', 'hearts', 'diamonds', 'clubs'];
/** Suit symbols by suit index: 0 spades, 1 hearts, 2 diamonds, 3 clubs. */
export const SUIT_SYMBOLS_TEXT: readonly string[] = ['♠', '♥', '♦', '♣'];

/** Spoken name of a card for screen readers. */
export function cardName(card: Card): string {
  return `${RANK_WORDS[rankOf(card)] ?? ''} of ${SUIT_WORDS[suitOf(card)] ?? ''}`.trim();
}

/** Rank as printed on a card: "10" for the ten, the letter for the others. */
export function rankLabel(rank: number): string {
  const symbol = RANK_SYMBOLS.charAt(rank);
  return symbol === 'T' ? '10' : symbol;
}

/** A card written with its suit symbol, like "K♠" or "10♥". */
export function cardSymbol(card: Card): string {
  return `${rankLabel(rankOf(card))}${SUIT_SYMBOLS_TEXT[suitOf(card)] ?? ''}`;
}

/** Cards written with suit symbols and separated by spaces. */
export function cardsSymbol(cards: readonly Card[]): string {
  return cards.map(cardSymbol).join(' ');
}

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A starting-hand class in words: "Ace-king, same suit", "Ace-king, different suits", "Pair of tens".
 * Used wherever the shorthand "AKs" / "AKo" / "TT" would otherwise reach the screen.
 */
export function handClassName(handClass: string): string {
  const high = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const low = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  if (high < 0 || low < 0) return handClass;
  if (high === low) return `Pair of ${RANK_PLURALS[high] ?? ''}`;
  const ranks = capitalize(`${RANK_WORDS[high] ?? ''}-${RANK_WORDS[low] ?? ''}`);
  return handClass.endsWith('s') ? `${ranks}, same suit` : `${ranks}, different suits`;
}

/** The short label inside one cell of the starting-hand chart: ranks as printed on cards, "A K", "10 9", "7 7". */
export function handClassCellLabel(handClass: string): string {
  const high = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const low = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  if (high < 0 || low < 0) return handClass;
  return `${rankLabel(high)} ${rankLabel(low)}`;
}

/** The before-the-flop plan in words, by situation. */
export const PREFLOP_RULE: Record<PreflopSituation, string> = {
  unopened: 'With no raise yet, raise the hands in the starting-hand chart for your seat and fold the rest.',
  limped: 'After others only called, raise the hands in the starting-hand chart for your seat and fold the rest.',
  facingRaise:
    'Against a raise, re-raise with a pair of aces, kings or queens or with ace-king. Call with a pair of jacks or tens, ace-queen, ace-jack same suit or king-queen same suit. Fold the rest.',
  facingReraise:
    'Against a re-raise, raise again with a pair of aces or kings. Call with a pair of queens or ace-king. Fold the rest.',
};

const lowerFirst = (text: string): string => text.charAt(0).toLowerCase() + text.slice(1);

export function formatPercent(share: number): string {
  return `${String(Math.round(share * 100))}%`;
}

const CHIP_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const SIGNED_CHIP_FORMAT = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1, signDisplay: 'exceptZero' });

function roundTenth(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

/** Formats an engine amount as clean chip count (1 BB = 10 chips). */
export function formatBb(chips: number, bigBlind: number): string {
  return CHIP_FORMAT.format(roundTenth((chips / bigBlind) * CHIPS_PER_BB));
}

/** Formats a signed big-blind delta as clean chip count (1 BB = 10 chips). */
export function formatSignedBb(bigBlinds: number): string {
  return SIGNED_CHIP_FORMAT.format(roundTenth(bigBlinds * CHIPS_PER_BB));
}

/** Formats an engine amount with a trailing "chips" word for standalone prose. */
export function formatChipsLabel(chips: number, bigBlind: number): string {
  const count = roundTenth((chips / bigBlind) * CHIPS_PER_BB);
  return `${CHIP_FORMAT.format(count)} ${Math.abs(count) === 1 ? 'chip' : 'chips'}`;
}

function cardsHelp(outs: number): string {
  return outs === 1 ? '1 improving card' : `${String(outs)} improving cards`;
}

function priceLine(outs: number, multiplier: number, chance: number, bet: number, pot: number, price: number): string {
  const total = pot + 2 * bet;
  return `${cardsHelp(outs)} × ${String(multiplier)} = ${formatPercent(chance)} draw odds. Call price: ${String(bet)} to win ${String(total)} (${formatPercent(price)}).`;
}

function explainPostflop(question: PostflopQuestion): string {
  const { spot } = question;
  const base = `You hold ${lowerFirst(MADE_NAME[spot.made])}. ${MADE_RULE[spot.made]}`;
  if (question.bet === 0 || spot.outs === 0) return base;
  const chance = (spot.outs * 2) / 100;
  const price = question.bet / (question.pot + 2 * question.bet);
  return `${base} ${priceLine(spot.outs, 2, chance, question.bet, question.pot, price)}`;
}

function explainPrice(question: PriceQuestion): string {
  const line = priceLine(question.outs, question.allIn ? 4 : 2, question.chance, question.bet, question.pot, question.price);
  return `${line} ${question.answer === 'call' ? 'Draw odds beat the call price, so call.' : 'Call price is too steep, so fold.'}`;
}

/** Explanation shown after answering in Practice. */
export function explainQuestion(question: Question): string {
  switch (question.drill) {
    case 'preflop': {
      const hand = handClassName(question.handClass);
      if (question.situation === 'unopened') {
        return question.answer === 'raise'
          ? `${hand} is strong enough to play from this seat, so raise.`
          : `${hand} is too weak to play from this seat, so fold.`;
      }
      if (question.answer === 'raise') return 'Re-raise only with a pair of aces, kings or queens, or with ace-king.';
      if (question.answer === 'call') return 'Call with a pair of jacks or tens, ace-queen, ace-jack same suit or king-queen same suit.';
      return 'Against a raise, continue only with a pair of aces, kings, queens, jacks or tens, ace-king, ace-queen, ace-jack same suit or king-queen same suit.';
    }
    case 'postflop':
      return explainPostflop(question);
    case 'price':
      return explainPrice(question);
    case 'ranking': {
      const first = CATEGORY_NAME[question.firstCategory];
      const second = CATEGORY_NAME[question.secondCategory];
      if (question.answer === 'tie') return `Both hands make the exact same ${lowerFirst(first)}. The pot is split.`;
      if (question.firstCategory === question.secondCategory) {
        return `Both hands make ${lowerFirst(first)}. Higher side cards decide the winner.`;
      }
      return `${first} beats ${lowerFirst(second)}.`;
    }
  }
}

const SITUATION_PHRASE: Record<PreflopSituation, string> = {
  unopened: 'no raise yet',
  limped: 'after callers',
  facingRaise: 'facing raise',
  facingReraise: 'facing re-raise',
};

export interface DecisionText {
  /** Where in the hand the decision happened and what the hero held. */
  where: string;
  done: string;
  advised: string;
}

/** Text for one row of the post-hand decision review. */
export function describeDecision(decision: HeroDecision): DecisionText {
  const done = ACTION_NOUN[decision.action];
  const advised = ACTION_NOUN[decision.advice];
  if (decision.street === 'preflop') {
    const seat = POSITION_NAME[decision.position];
    const situation = SITUATION_PHRASE[decision.situation];
    return { where: `${STREET_NAME.preflop}, ${handClassName(decision.handClass)}, ${seat}, ${situation}`, done, advised };
  }
  return { where: `${STREET_NAME[decision.street]}, ${lowerFirst(MADE_NAME[decision.spot.made])}`, done, advised };
}

const SITUATION_NAME: Record<string, string> = {
  unopened: 'No Raise Yet',
  facingRaise: 'Facing Raise',
};

const TOPIC_NAME: Record<string, string> = {
  oneCard: 'One card to come',
  twoCards: 'Two cards to come',
  category: 'Hand categories',
  kicker: 'Side cards',
};

const SOLVER_TOPIC_NAME: Record<string, string> = {
  'turn:open': 'Turn, checked to you',
  'turn:bet': 'Turn, facing bet',
  'turn:raise': 'Turn, facing raise',
  'river:open': 'River, checked to you',
  'river:bet': 'River, facing bet',
  'river:raise': 'River, facing raise',
};

const isPosition = (value: string): value is PositionGroup => value in POSITION_NAME;
const isMadeHand = (value: string): value is MadeHand => value in MADE_NAME;

/** Readable name of a practice topic bucket. */
export function topicName(drill: DrillId, bucket: string): string {
  if (drill === 'preflop') {
    const [situation = '', position = ''] = bucket.split(':');
    const seat = isPosition(position) ? POSITION_NAME[position] : position;
    return `${SITUATION_NAME[situation] ?? situation} · ${seat}`;
  }
  if (drill === 'postflop' && isMadeHand(bucket)) return MADE_NAME[bucket];
  if (drill === 'solver') return SOLVER_TOPIC_NAME[bucket] ?? bucket;
  return TOPIC_NAME[bucket] ?? bucket;
}

/** Label on an answer button in Practice. */
export function choiceLabel(question: Question, choice: string): string {
  switch (question.drill) {
    case 'preflop':
      if (choice === 'raise') return question.situation === 'facingRaise' ? 'Re-raise' : 'Raise';
      return choice === 'call' ? 'Call' : 'Fold';
    case 'postflop':
      if (choice === 'bet') return 'Bet 2/3 pot';
      if (choice === 'raise') return 'Raise';
      if (choice === 'call') return 'Call';
      return choice === 'check' ? 'Check' : 'Fold';
    case 'price':
      return choice === 'call' ? 'Call' : 'Fold';
    case 'ranking':
      if (choice === 'first') return 'Hand A';
      return choice === 'second' ? 'Hand B' : 'Split';
  }
}

/** One-line outcome of a hand from the hero's perspective. */
export function resultText(netChips: number, bigBlind: number): string {
  if (netChips > 0) return `You win ${formatChipsLabel(netChips, bigBlind)}`;
  return netChips < 0 ? `You lose ${formatChipsLabel(-netChips, bigBlind)}` : 'Break even';
}

/** One-line action summary in hand replay, e.g. "Loose Caller 1: raise to 30". */
export function actionSentence(name: string, action: LoggedAction, bigBlind: number): string {
  const move = ACTION_NOUN[action.type];
  if (action.type === 'call') return `${name}: ${move} ${formatBb(action.amount, bigBlind)}`;
  if (action.type === 'bet') return `${name}: ${move} ${formatBb(action.to, bigBlind)}`;
  if (action.type === 'raise') return `${name}: ${move} to ${formatBb(action.to, bigBlind)}`;
  return `${name}: ${move}`;
}

export const SOLVER_LOAD_FAILURE: Record<LoadFailure, string> = {
  unreachable: 'Could not reach the local server. Check that Poker Lab is still running.',
  missing: 'Practice spot library (showdown-drills.json) is missing.',
  invalid: 'Practice spot library contains invalid data.',
};

/** Heads-up coach spots: Big Blind acts first after the flop, Late acts last. */
export const SOLVER_SEAT_NAME: Record<Seat, string> = { 0: POSITION_NAME.bb, 1: POSITION_NAME.late };

const PREFLOP_STORY: Record<SolverScenario, Record<Seat, string>> = {
  'single-raised': {
    0: 'Before the flop, you call a late-seat raise from the Big Blind.',
    1: 'Before the flop, you raise from a late seat and the Big Blind calls.',
  },
  'three-bet': {
    0: 'Before the flop, you re-raise a late-seat raise from the Big Blind and your opponent calls.',
    1: 'Before the flop, you raise from a late seat, the Big Blind re-raises, and you call.',
  },
};

const FLOP_STORY: Record<FlopLine, Record<Seat, string>> = {
  'check-check': { 0: 'Both players check the flop.', 1: 'Both players check the flop.' },
  'check-bet-call': {
    0: 'On the flop, you check, your opponent bets, and you call.',
    1: 'On the flop, your opponent checks, you bet, and your opponent calls.',
  },
  'bet-call': { 0: 'On the flop, you bet and your opponent calls.', 1: 'On the flop, your opponent bets and you call.' },
};

const STREET_PLACE: Record<SolverStreet, string> = { turn: 'On the turn,', river: 'On the river,' };

function stepPhrase(step: SolverStep, hero: Seat, bigBlind: number): string {
  const mine = step.seat === hero;
  const sum = formatBb(step.amount, bigBlind);
  switch (step.kind) {
    case 'fold':
      return mine ? 'you fold' : 'opponent folds';
    case 'check':
      return mine ? 'you check' : 'opponent checks';
    case 'call':
      return mine ? 'you call' : 'opponent calls';
    case 'bet':
      return mine ? `you bet ${sum}` : `opponent bets ${sum}`;
    case 'raise':
      return mine ? `you raise to ${sum}` : `opponent raises to ${sum}`;
    case 'allin':
      return mine ? 'you go all-in' : 'opponent goes all-in';
  }
}

function streetStory(question: SolverQuestion, street: SolverStreet, bigBlind: number): string {
  const steps = question.history.filter((step) => step.street === street);
  if (steps.length === 0) return `${STREET_PLACE[street]} action is on you.`;
  if (steps.length === 2 && steps.every((step) => step.kind === 'check')) return `${STREET_PLACE[street]} both players check.`;
  return `${STREET_PLACE[street]} ${steps.map((step) => stepPhrase(step, question.seat, bigBlind)).join(', ')}.`;
}

/** Action sequence up to the decision point in the Turn & River Coach. */
export function solverStory(question: SolverQuestion, bigBlind: number): string {
  const streets: SolverStreet[] = question.street === 'river' && question.history.some((step) => step.street === 'turn')
    ? ['turn', 'river']
    : [question.street];
  return [
    PREFLOP_STORY[question.scenario][question.seat],
    FLOP_STORY[question.flopLine][question.seat],
    ...streets.map((street) => streetStory(question, street, bigBlind)),
  ].join(' ');
}

/** The explicit opponent behavior and betting limit used in a practice spot. */
export function showdownAssumption(question: SolverQuestion): string {
  if (question.toCall === 0) return 'The opponent calls with top pair or better. Checking or being called goes straight to showdown.';
  const raises = question.history.filter((step) => step.street === question.street && ['bet', 'raise', 'allin'].includes(step.kind));
  if (raises.length > 1) return 'The opponent raised all-in. Their range favors strong hands. A call goes straight to showdown.';
  return question.street === 'river'
    ? 'Your opponent is all-in. Their range includes made hands and bluffs.'
    : 'The opponent bet all-in with a mix of made hands, draws and bluffs. A call goes straight to showdown.';
}

export function showdownShare(question: SolverQuestion): string {
  const action = question.toCall === 0 ? 'check' : 'call';
  return `Expected share of the pot if you ${action}: ${formatPercent(question.equity)}.`;
}

/** Pot size, amount to call, and remaining chips behind. */
export function solverMoney(question: SolverQuestion, bigBlind: number): string {
  const pot = `Pot: ${formatChipsLabel(question.pot, bigBlind)}`;
  const left = `Chips behind: ${formatChipsLabel(question.stack, bigBlind)}.`;
  return question.toCall > 0
    ? `${pot} (including opponent's bet). ${formatBb(question.toCall, bigBlind)} to call. ${left}`
    : `${pot}. ${left}`;
}

interface SolverMove {
  kind: MoveKind;
  amount: number;
}

/** Label on an answer button in the Turn & River Coach. */
export function solverChoiceLabel(move: SolverMove, bigBlind: number): string {
  const sum = formatBb(move.amount, bigBlind);
  switch (move.kind) {
    case 'fold':
    case 'check':
      return ACTION_LABEL[move.kind];
    case 'call':
    case 'bet':
      return `${ACTION_LABEL[move.kind]} ${sum}`;
    case 'raise':
      return `${ACTION_LABEL.raise} to ${sum}`;
    case 'allin':
      return 'All-in';
  }
}

/** Move description for "Coach: ..." feedback after an incorrect answer. */
export function solverChoiceNoun(move: SolverMove, bigBlind: number): string {
  const sum = formatBb(move.amount, bigBlind);
  switch (move.kind) {
    case 'fold':
    case 'check':
    case 'call':
      return ACTION_NOUN[move.kind];
    case 'bet':
      return `${ACTION_NOUN.bet} ${sum}`;
    case 'raise':
      return `${ACTION_NOUN.raise} to ${sum}`;
    case 'allin':
      return 'all-in';
  }
}

/** Why a hand or row was left out, in words a player can act on. */
const SKIP_CAUSE_NAME: Record<SkipCause, string> = {
  notHoldem: "it is not no-limit hold'em",
  noHeroCards: 'your own cards are missing',
  tooFewPlayers: 'fewer than two players',
  emptyButton: 'the dealer seat is empty',
  noTable: 'the table line is missing',
  noBlinds: 'the blinds are missing',
  unreadableAmount: 'a chip amount could not be read',
  runTwice: 'the board was run twice',
  chipsMismatch: 'the chips paid in and won do not add up',
  malformed: 'the hand is cut off or garbled',
  notARecord: 'the row is not a saved hand',
};

/** "3 hands skipped: the chips paid in and won do not add up (2); the blinds are missing (1)." Empty when nothing was skipped. */
export function skippedSentence(skipped: Partial<Record<SkipCause, number>>): string {
  const entries = (Object.entries(skipped) as [SkipCause, number][]).filter(([, count]) => count > 0).sort(([, a], [, b]) => b - a);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return '';
  const causes = entries.map(([cause, count]) => (entries.length === 1 ? SKIP_CAUSE_NAME[cause] : `${SKIP_CAUSE_NAME[cause]} (${String(count)})`));
  return `${String(total)} ${total === 1 ? 'hand' : 'hands'} skipped: ${causes.join('; ')}.`;
}

/** Summary notice after importing hand history or backup files. */
export function importNotice(summary: ImportSummary): string {
  const parts: string[] = [];
  if (summary.imported > 0 || summary.skippedTotal > 0) parts.push(`Imported hands: ${String(summary.imported)}.`);
  if (summary.skippedTotal > 0) parts.push(skippedSentence(summary.skipped));
  if (summary.otherLanguageFiles > 0) {
    parts.push(
      'This file looks like a hand history in another language. Set the hand history language to English and export again.',
    );
  }
  if (summary.unknownFiles > 0) {
    parts.push(`Files without hands: ${String(summary.unknownFiles)}. Not a hand history (.txt) or Poker Lab backup.`);
  }
  return parts.join(' ');
}
