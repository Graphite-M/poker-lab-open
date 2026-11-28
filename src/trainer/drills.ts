import { fullDeck, parseCards, shuffle, type Card, type Rng } from '../core/cards';
import { HandCategory, categoryOf, evaluate } from '../core/evaluate';
import { allHandClasses, chenScore, combosOf, sampleHand } from '../core/hands';
import { classifyMadeHand, type MadeHand } from '../core/madeHand';
import { callPrice, countOuts } from '../core/odds';
import type { PositionGroup } from '../core/positions';
import {
  drawChance,
  postflopAdvice,
  preflopAdvice,
  type PostflopAction,
  type PostflopSpot,
  type PreflopAction,
} from '../core/schema';
import { describeSpot } from '../core/spot';

export type DrillId = 'preflop' | 'postflop' | 'price' | 'ranking' | 'solver';
export const DRILL_IDS: readonly DrillId[] = ['preflop', 'postflop', 'price', 'ranking', 'solver'];
/** Drills whose questions are made on the spot from the schemas. The solver drill reads solved questions from a file. */
export type SchemaDrillId = Exclude<DrillId, 'solver'>;

export interface PracticeFocus {
  drill: 'preflop' | 'postflop' | 'price';
  bucket: string;
  facingBet?: true;
}

export type DrilledSituation = 'unopened' | 'facingRaise';

/** Which action does schema 1 choose for this hand in this seat? */
export interface PreflopQuestion {
  drill: 'preflop';
  bucket: string;
  hero: [Card, Card];
  handClass: string;
  position: PositionGroup;
  situation: DrilledSituation;
  choices: PreflopAction[];
  answer: PreflopAction;
}

/** Which action does schema 2 choose with this hand on this board? */
export interface PostflopQuestion {
  drill: 'postflop';
  bucket: string;
  hero: [Card, Card];
  board: Card[];
  /** The pot before the bet we may be facing. */
  pot: number;
  /** The bet we face, zero when nobody has bet. */
  bet: number;
  spot: PostflopSpot;
  choices: PostflopAction[];
  answer: PostflopAction;
}

/** Does the chance of completing the draw beat the price of the call? */
export interface PriceQuestion {
  drill: 'price';
  bucket: string;
  hero: [Card, Card];
  board: Card[];
  pot: number;
  bet: number;
  /** The bet puts the opponent all-in, so both remaining cards come without further cost. */
  allIn: boolean;
  outs: number;
  chance: number;
  price: number;
  choices: ('call' | 'fold')[];
  answer: 'call' | 'fold';
}

/** Which of two hands wins on this board? */
export interface RankingQuestion {
  drill: 'ranking';
  bucket: string;
  first: [Card, Card];
  second: [Card, Card];
  board: Card[];
  firstCategory: HandCategory;
  secondCategory: HandCategory;
  choices: ('first' | 'second' | 'tie')[];
  answer: 'first' | 'second' | 'tie';
}

export type Question = PreflopQuestion | PostflopQuestion | PriceQuestion | RankingQuestion;

const UNOPENED_SEATS: readonly PositionGroup[] = ['early', 'middle', 'late', 'sb'];
const RAISED_SEATS: readonly PositionGroup[] = ['middle', 'late', 'sb', 'bb'];
const MADE_HANDS: readonly MadeHand[] = ['strong', 'topPair', 'weakPair', 'draw', 'nothing'];
const POTS: readonly number[] = [40, 60, 80, 100, 120, 160];
const PRICE_BET_FRACTIONS: readonly number[] = [0.1, 0.15, 0.2, 0.25, 0.33, 0.5, 0.75, 1];

const UNOPENED_SHARE = 0.6;
const INTERESTING_SCORE = 6;
const INTERESTING_WEIGHT = 4;
const SMALL_BET = 0.25;
const BIG_BET = 0.75;
const ALL_IN_SHARE = 0.35;
const MIN_PRICE_GAP = 0.02;
const MAX_TRIES = 4000;

function pick<Item>(items: readonly Item[], rng: Rng): Item {
  return items[Math.floor(rng() * items.length)] as Item;
}

function deal(count: number, rng: Rng): Card[] {
  return shuffle(fullDeck(), rng).slice(0, count);
}

const HAND_CLASSES = allHandClasses();
// Hands worth thinking about come up more often than obvious folds like 7-2.
const CLASS_WEIGHTS = HAND_CLASSES.map(
  (handClass) => combosOf(handClass) * (chenScore(handClass) >= INTERESTING_SCORE ? INTERESTING_WEIGHT : 1),
);
const TOTAL_CLASS_WEIGHT = CLASS_WEIGHTS.reduce((sum, weight) => sum + weight, 0);

function pickHandClass(rng: Rng): string {
  let roll = rng() * TOTAL_CLASS_WEIGHT;
  for (let index = 0; index < HAND_CLASSES.length; index += 1) {
    roll -= CLASS_WEIGHTS[index] as number;
    if (roll < 0) return HAND_CLASSES[index] as string;
  }
  return HAND_CLASSES[HAND_CLASSES.length - 1] as string;
}

function parsePreflopFocus(focus: string | undefined): { situation: DrilledSituation; position: PositionGroup } | null {
  if (focus === undefined) return null;
  const [situation, position] = focus.split(':');
  if (situation === 'unopened') {
    const seat = UNOPENED_SEATS.find((candidate) => candidate === position);
    return seat === undefined ? null : { situation, position: seat };
  }
  if (situation === 'facingRaise') {
    const seat = RAISED_SEATS.find((candidate) => candidate === position);
    return seat === undefined ? null : { situation, position: seat };
  }
  return null;
}

/** Whether the Before Flop drill has questions on this topic ("facingRaise:bb"); it has no unopened Big Blind topic. */
export function isPreflopTopic(bucket: string): boolean {
  return parsePreflopFocus(bucket) !== null;
}

function preflopQuestion(rng: Rng, focus?: string): PreflopQuestion {
  const wanted = parsePreflopFocus(focus);
  const situation: DrilledSituation = wanted?.situation ?? (rng() < UNOPENED_SHARE ? 'unopened' : 'facingRaise');
  const position = wanted?.position ?? pick(situation === 'unopened' ? UNOPENED_SEATS : RAISED_SEATS, rng);
  const choices: PreflopAction[] = situation === 'unopened' ? ['raise', 'fold'] : ['raise', 'call', 'fold'];

  // Choosing the answer first keeps the drill from being mostly folds.
  const target = pick(choices, rng);
  let handClass = pickHandClass(rng);
  for (let tries = 0; tries < MAX_TRIES && preflopAdvice(handClass, position, situation) !== target; tries += 1) {
    handClass = pickHandClass(rng);
  }

  return {
    drill: 'preflop',
    bucket: `${situation}:${position}`,
    hero: sampleHand(handClass, rng),
    handClass,
    position,
    situation,
    choices,
    answer: preflopAdvice(handClass, position, situation),
  };
}

function postflopQuestion(rng: Rng, focus: string | undefined, facingBet: boolean): PostflopQuestion {
  const target = MADE_HANDS.find((made) => made === focus) ?? pick(MADE_HANDS, rng);
  const boardSize = target === 'draw' ? pick([3, 4], rng) : pick([3, 4, 5], rng);

  let cards = deal(2 + boardSize, rng);
  for (let tries = 0; tries < MAX_TRIES && classifyMadeHand(cards.slice(0, 2), cards.slice(2)) !== target; tries += 1) {
    cards = deal(2 + boardSize, rng);
  }
  if (facingBet && target === 'weakPair' && classifyMadeHand(cards.slice(0, 2), cards.slice(2)) !== target) {
    cards = parseCards('Ah 4c Qh 8s 4d');
  }
  const hero: [Card, Card] = [cards[0] as Card, cards[1] as Card];
  const board = cards.slice(2);

  const roll = rng();
  const pot = pick(POTS, rng);
  const noBetShare = facingBet ? 0 : target === 'draw' ? 0.15 : 0.35;
  const smallBetShare = facingBet ? 0.5 : noBetShare + 0.3;
  let bet = 0;
  if (roll >= noBetShare) bet = Math.round(pot * (roll < smallBetShare ? SMALL_BET : BIG_BET));

  const spot = describeSpot({
    hole: hero,
    board,
    pot: pot + bet,
    toCall: bet,
    streetsBet: 0,
    facingRaise: false,
    callEndsBetting: false,
  });
  return {
    drill: 'postflop',
    bucket: spot.made,
    hero,
    board,
    pot,
    bet,
    spot,
    choices: bet === 0 ? ['bet', 'check'] : ['raise', 'call', 'fold'],
    answer: postflopAdvice(spot).action,
  };
}

function buildPriceQuestion(hero: [Card, Card], board: Card[], pot: number, bet: number, allIn: boolean): PriceQuestion {
  const outs = countOuts(hero, board);
  const cardsToCome = board.length === 3 ? 2 : 1;
  const chance = drawChance({ outs, cardsToCome, callEndsBetting: allIn });
  const price = callPrice(pot + bet, bet);
  return {
    drill: 'price',
    bucket: allIn ? 'twoCards' : 'oneCard',
    hero,
    board,
    pot,
    bet,
    allIn,
    outs,
    chance,
    price,
    choices: ['call', 'fold'],
    answer: chance > price ? 'call' : 'fold',
  };
}

function priceQuestion(rng: Rng, focus?: string): PriceQuestion {
  const target = pick<'call' | 'fold'>(['call', 'fold'], rng);
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const boardSize = focus === 'twoCards' ? 3 : pick([3, 4], rng);
    const cards = deal(2 + boardSize, rng);
    const hero: [Card, Card] = [cards[0] as Card, cards[1] as Card];
    const board = cards.slice(2);
    if (classifyMadeHand(hero, board) !== 'draw') continue;

    let allIn = boardSize === 3 && rng() < ALL_IN_SHARE;
    if (focus === 'twoCards') allIn = true;
    if (focus === 'oneCard') allIn = false;
    const pot = pick(POTS, rng);
    const bet = Math.max(1, Math.round(pot * pick(PRICE_BET_FRACTIONS, rng)));
    const question = buildPriceQuestion(hero, board, pot, bet, allIn);
    if (Math.abs(question.chance - question.price) < MIN_PRICE_GAP || question.answer !== target) continue;
    return question;
  }
  // Practically unreachable; a fixed flush draw keeps the drill running if it ever happens.
  const [first, second, ...board] = parseCards('Ah Kh 7h 2h 9c');
  return buildPriceQuestion([first as Card, second as Card], board, 100, 10, focus === 'twoCards');
}

function rankingQuestion(rng: Rng, focus?: string): RankingQuestion {
  let cards = deal(9, rng);
  for (let tries = 0; tries < MAX_TRIES; tries += 1) {
    const board = cards.slice(4);
    const firstCategory = categoryOf(evaluate([...cards.slice(0, 2), ...board]));
    const secondCategory = categoryOf(evaluate([...cards.slice(2, 4), ...board]));
    const sameCategory = firstCategory === secondCategory;
    const interesting = Math.max(firstCategory, secondCategory) >= HandCategory.Pair;
    const fitsFocus = (focus !== 'kicker' || sameCategory) && (focus !== 'category' || !sameCategory);
    if (interesting && fitsFocus) break;
    cards = deal(9, rng);
  }

  const first: [Card, Card] = [cards[0] as Card, cards[1] as Card];
  const second: [Card, Card] = [cards[2] as Card, cards[3] as Card];
  const board = cards.slice(4);
  const firstScore = evaluate([...first, ...board]);
  const secondScore = evaluate([...second, ...board]);
  const firstCategory = categoryOf(firstScore);
  const secondCategory = categoryOf(secondScore);
  let answer: RankingQuestion['answer'] = 'tie';
  if (firstScore > secondScore) answer = 'first';
  if (firstScore < secondScore) answer = 'second';
  return {
    drill: 'ranking',
    bucket: firstCategory === secondCategory ? 'kicker' : 'category',
    first,
    second,
    board,
    firstCategory,
    secondCategory,
    choices: ['first', 'second', 'tie'],
    answer,
  };
}

/**
 * Builds the next question of a drill.
 * @param focus a topic (the `bucket` of earlier questions) to practise; unknown topics are ignored.
 */
export function nextQuestion(drill: SchemaDrillId, rng: Rng, focus?: string, facingBet = false): Question {
  switch (drill) {
    case 'preflop':
      return preflopQuestion(rng, focus);
    case 'postflop':
      return postflopQuestion(rng, focus, facingBet);
    case 'price':
      return priceQuestion(rng, focus);
    case 'ranking':
      return rankingQuestion(rng, focus);
  }
}
