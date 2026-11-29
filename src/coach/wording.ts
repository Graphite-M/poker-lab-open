import type { PositionGroup } from '../core/positions';
import { rangeOfClasses, rangeShare } from '../core/ranges';
import { RERAISE_HANDS, FOUR_BET_HANDS, openRange, openSeatFor } from '../core/schema';
import type { ActionType, Street } from '../game/engine';
import { POSITION_NAME, WEAK_PAIR_BET_LIMIT } from '../text/en';
import { mistakesForReview, type DecisionFact, type HandFacts, type PlanAction } from './facts';
import type { OddsBasis } from './likelyHands';

/**
 * Plain-English sentences built from the facts. The same lines are given to the model as its
 * only source and to the verifier as the allow-list, and the offline coach writes its own
 * explanation from them, so all three always speak about exactly the same numbers and cards.
 */

/** What a coach reply contains, whoever wrote it. */
export interface CoachText {
  headline: string;
  /** One short paragraph per mistake, separated by a new line. Computed from the facts. */
  explanation: string;
  /** The rule-book lesson of the hand. */
  tip: string;
  /** A model-selected follow-up question, rendered and scored from the facts by the app. */
  questionId: string | null;
  betChips?: number;
}

const STREET_PLACE: Record<Street, string> = {
  preflop: 'before the flop',
  flop: 'on the flop',
  turn: 'on the turn',
  river: 'on the river',
};

const LESSON_TOPIC: Record<Street, string> = {
  preflop: 'preflop play',
  flop: 'the flop',
  turn: 'the turn',
  river: 'the river',
};

const PLAYED: Record<ActionType, string> = {
  fold: 'folded',
  check: 'checked',
  call: 'called',
  bet: 'bet',
  raise: 'raised',
};

const PLAN_VERB: Record<PlanAction, string> = {
  fold: 'fold',
  check: 'check',
  call: 'call',
  bet: 'bet',
  raise: 'raise',
};

const chipsText = (chips: number): string => `${String(chips)} ${chips === 1 ? 'chip' : 'chips'}`;
const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const timesOf = (times: number, chances: number): string => `${String(times)} of ${String(chances)} times`;

function placeOf(fact: DecisionFact): string {
  return fact.board === '' ? STREET_PLACE[fact.street] : `${STREET_PLACE[fact.street]} (${fact.board})`;
}

function resultLine(facts: HandFacts): string {
  if (facts.resultChips > 0) return `Result: you won ${chipsText(facts.resultChips)}.`;
  if (facts.resultChips < 0) return `Result: you lost ${chipsText(-facts.resultChips)}.`;
  return 'Result: you broke even.';
}

function priceText(fact: DecisionFact): string {
  if (fact.toCallChips <= 0) return `Pot ${chipsText(fact.potChips)}, nothing to call.`;
  if (fact.callPricePct === null) return `Pot ${chipsText(fact.potChips)}, ${chipsText(fact.toCallChips)} to call.`;
  return `Pot ${chipsText(fact.potChips)}, ${chipsText(fact.toCallChips)} to call, call price ${String(fact.callPricePct)}%.`;
}

/** "a Late seat", "the Big Blind". */
function seatPhrase(seat: PositionGroup): string {
  if (seat === 'sb' || seat === 'bb') return `the ${POSITION_NAME[seat]}`;
  return `${seat === 'early' ? 'an' : 'a'} ${POSITION_NAME[seat]} seat`;
}

const BLUFF_WORDS = { few: 'few bluffs', some: 'some bluffs', many: 'many bluffs' } as const;

function othersText(others: number, kind: HandFacts['kind']): string {
  if (others === 0) return '';
  const who = kind === 'table' ? 'agent' : 'opponent';
  return `, plus ${String(others)} more ${others === 1 ? who : `${who}s`} still in`;
}

/**
 * Who a chance to win is measured against, in words: "random cards", "the hands the chart raises with
 * from a Late seat", "the hands that usually bet here (a pair or better, a draw, and some bluffs)".
 * No rank and no number, so it never widens what the verifier lets a model say.
 */
export function oddsBasisText(basis: OddsBasis, kind: HandFacts['kind']): string {
  switch (basis.kind) {
    case 'random':
      return 'random cards';
    case 'raise': {
      const hands =
        basis.role === 'opener'
          ? `the hands the chart raises with from ${seatPhrase(basis.seat)}`
          : basis.role === 'reraiser'
            ? 'the hands the chart re-raises with'
            : 'the hands the chart raises a re-raise with';
      return `${hands}${othersText(basis.others, kind)}`;
    }
    case 'bet': {
      const value = basis.raise ? 'top pair or better, some draws' : basis.river ? 'top pair or better' : 'a pair or better, a draw';
      return `the hands that usually ${basis.raise ? 'raise' : 'bet'} here (${value}, and ${BLUFF_WORDS[basis.bluffs]})${othersText(basis.others, kind)}`;
    }
    case 'entered':
      return 'the hands they entered the pot with';
  }
}

/** The same in two or three words, for a label: "random cards", "a Late raiser", "a bettor". */
export function oddsBasisShort(basis: OddsBasis): string {
  switch (basis.kind) {
    case 'random':
      return 'random cards';
    case 'raise':
      return basis.role === 'opener' ? `a ${POSITION_NAME[basis.seat]} raiser` : 'a re-raiser';
    case 'bet':
      return basis.raise ? 'a raiser' : 'a bettor';
    case 'entered':
      return 'their hands';
  }
}

/** What the measured hands are, with their size, for the help bubble. */
function oddsBasisHelp(basis: OddsBasis): string {
  switch (basis.kind) {
    case 'random':
      return 'Nobody had shown strength yet, so their cards count as random.';
    case 'raise': {
      const classes = basis.role === 'opener' ? openRange(openSeatFor(basis.seat)) : basis.role === 'reraiser' ? RERAISE_HANDS : FOUR_BET_HANDS;
      const share = Math.max(1, Math.round(rangeShare(rangeOfClasses(classes)) * 100));
      return `This assumes the raiser plays the starting-hand chart: the strongest ${String(share)}% of starting hands.`;
    }
    case 'bet':
      return `This assumes the bettor started with the chart's hands and bets with top pair or better (a weaker pair or a draw too, before the river), plus ${BLUFF_WORDS[basis.bluffs]}.`;
    case 'entered':
      return 'This assumes each player still in started with the chart\'s hands for what they did before the flop.';
  }
}

function opponentsText(fact: DecisionFact, kind: HandFacts['kind']): string {
  const who = kind === 'table' ? 'agent' : 'opponent';
  return fact.opponentsLeft === 1 ? `1 ${who} still in` : `${String(fact.opponentsLeft)} ${who}s still in`;
}

/** "a pair of aces", "ace-king, same suit", "top pair", "a weak pair", "nothing". */
function holdingPhrase(fact: DecisionFact): string {
  const lower = fact.holding.charAt(0).toLowerCase() + fact.holding.slice(1);
  if (fact.street === 'preflop') return lower.startsWith('pair of') ? `a ${lower}` : lower;
  if (lower === 'weak pair' || lower === 'flush or straight draw') return `a ${lower}`;
  return lower;
}

/** Where the player acts, in one sentence; empty when it does not apply. */
function orderText(fact: DecisionFact): string {
  if (fact.actingOrder === null) return '';
  if (fact.street === 'preflop') {
    return fact.actingOrder === 'first'
      ? 'After the flop you would act before the raiser, which is a disadvantage.'
      : 'After the flop you would act after the raiser, which is an advantage that favours calling.';
  }
  if (fact.actingOrder === 'first') return 'You act first on this round, which is a disadvantage.';
  return fact.actingOrder === 'last' ? 'You act last on this round, which is an advantage.' : 'Some players act after you on this round.';
}

/** The number the plan's own rule used, in one sentence; empty when the holding alone or the chart decided. */
function ruleNumberText(fact: DecisionFact): string {
  if (fact.drawChancePct !== null) return `Chance to complete your draw: ${String(fact.drawChancePct)}%.`;
  if (fact.priceLimitPct !== null) return `The plan calls with ${holdingPhrase(fact)} up to a call price of ${String(fact.priceLimitPct)}%.`;
  return '';
}

/** One decision as a fact line. */
export function decisionLine(fact: DecisionFact, kind: HandFacts['kind']): string {
  const caveat = oddsCaveat(fact);
  return [
    `Decision ${String(fact.step)}, ${placeOf(fact)}: you held ${holdingPhrase(fact)}, ${opponentsText(fact, kind)}.`,
    priceText(fact),
    `Chance to win against ${oddsBasisText(fact.oddsBasis, kind)}: ${String(fact.winChancePct)}%.`,
    ruleNumberText(fact),
    orderText(fact),
    `You ${PLAYED[fact.played]}. The lab's plan: ${PLAN_VERB[fact.plan]}.`,
    fact.matched ? 'This matched the plan.' : 'This differed from the plan.',
    `Rule: ${fact.rule}`,
    caveat === null ? '' : `Why the plan does not follow that chance and price: ${caveat}`,
    fact.chipCost === null
      ? ''
      : fact.played === 'fold'
        ? `If calling reached showdown with no further betting, its estimated net value is about ${chipsText(fact.chipCost)}.`
        : `If this call reached showdown with no further betting, it is estimated to cost about ${chipsText(fact.chipCost)} compared with folding.`,
    fact.chipsAtStake !== null && fact.chipsAtStake > 0
      ? `The amount put in differs from the plan by about ${chipsText(fact.chipsAtStake)}.`
      : '',
  ]
    .filter((part) => part !== '')
    .join(' ');
}

/** The agents' read as fact lines, for table hands. */
function readLines(facts: HandFacts): string[] {
  const read = facts.agentRead;
  if (read === null) return [];
  return [
    `How the agents read you after ${String(read.handsWatched)} hands: "${read.tag}".`,
    `Facing a bet after the flop you folded ${timesOf(read.foldedAfterFlop.times, read.foldedAfterFlop.chances)}.`,
    `Facing a raise before the flop you folded ${timesOf(read.foldedBeforeFlop.times, read.foldedBeforeFlop.chances)}.`,
    `After the flop you bet or raised ${timesOf(read.aggressiveAfterFlop.times, read.aggressiveAfterFlop.chances)}.`,
    `What the agents do about it: ${read.explanation}`,
  ];
}

const continues = (action: PlanAction | ActionType): boolean => action === 'call' || action === 'bet' || action === 'raise';

const sideOf = (chance: number, price: number): string => (chance > price ? 'above' : chance < price ? 'below' : 'equal to');

/** Explain the lab rule when its choice differs from estimated showdown chance versus call price. */
export function oddsCaveat(fact: DecisionFact): string | null {
  if (fact.oddsAgreeWithPlan !== false) return null;
  const continuesWithPlan = continues(fact.plan);
  if (fact.street === 'preflop') {
    return continuesWithPlan
      ? 'The lab\'s starting-hand chart allows this hand against the raise.'
      : 'The lab\'s starting-hand chart folds this hand against the raise.';
  }
  if (fact.decidedBy === 'drawOdds' && fact.drawChancePct !== null && fact.callPricePct !== null) {
    return `The lab ${continuesWithPlan ? 'calls' : 'folds'} based on draw chance: ${String(fact.drawChancePct)}% to complete, against a call price of ${String(fact.callPricePct)}%.`;
  }
  if (fact.decidedBy === 'priceLimit' && fact.priceLimitPct !== null && fact.callPricePct !== null) {
    return `The lab calls with ${holdingPhrase(fact)} only at call prices up to ${String(fact.priceLimitPct)}%; here the price is ${String(fact.callPricePct)}%.`;
  }
  if (fact.holding === 'top pair' && fact.oddsBasis.kind === 'bet' && fact.oddsBasis.raise) {
    return 'Against a raise, the lab folds top pair when more betting can follow.';
  }
  if (!continuesWithPlan) return 'The lab\'s simple hand rule folds here.';
  return `The lab's simple hand rule continues with ${holdingPhrase(fact)} here.`;
}

/**
 * The lesson of one decision that differed from the plan: what to do instead, about this exact
 * mistake, with this hand's cards and numbers. Never the agents' read and never another mistake.
 */
export function lessonFor(fact: DecisionFact): string {
  const holding = holdingPhrase(fact);
  const place = STREET_PLACE[fact.street];
  const drawOdds =
    fact.drawChancePct === null || fact.callPricePct === null
      ? ''
      : ` (chance to complete it ${String(fact.drawChancePct)}%, call price ${String(fact.callPricePct)}%)`;
  switch (fact.leak) {
    case 'limp':
      return fact.plan === 'raise'
        ? `With ${holding} and no raise yet, raise instead of just calling the blind.`
        : `With ${holding} and no raise yet, fold: it is not in the starting-hand chart for your seat.`;
    case 'looseOpen':
      return `With ${holding} and no raise yet, fold: it is not in the starting-hand chart for your seat.`;
    case 'missedOpen':
      return `With ${holding} and no raise yet, raise: it is in the starting-hand chart for your seat.`;
    case 'looseCall':
      return `Against a raise, fold ${holding}: call only with the hands the rule lists.`;
    case 'missedReraise':
      return `Against a raise, re-raise with ${holding} instead of just calling.`;
    case 'looseReraise':
      return fact.plan === 'call'
        ? `Against a raise, just call with ${holding}: re-raise only with the strongest hands.`
        : `Against a raise, fold ${holding}: re-raise only with the strongest hands.`;
    case 'tightFold':
      return fact.plan === 'raise'
        ? `Against a raise, re-raise with ${holding} instead of folding.`
        : `Against a raise, call with ${holding}: it is strong enough to keep playing.`;
    case 'bluff':
      return `With ${holding} ${place}, ${PLAN_VERB[fact.plan]} instead of betting: bet when you have a pair or better.`;
    case 'thinBet':
      return `With ${holding} ${place}, ${PLAN_VERB[fact.plan]} instead of betting: ${fact.holding.toLowerCase() === 'top pair' ? 'bet top pair two rounds at most' : 'a weak pair wins small pots, not big ones'}.`;
    case 'passive':
      return `With ${holding} ${place}, ${PLAN_VERB[fact.plan]}: a strong hand should make the pot bigger.`;
    case 'callTopPair':
      return fact.priceLimitPct !== null && fact.callPricePct !== null
        ? `With top pair ${place}, call only when the call price is at most ${String(fact.priceLimitPct)}%; here it is ${String(fact.callPricePct)}%.`
        : `With top pair ${place}, fold to a raise if more betting can follow.`;
    case 'callWeakPair':
      return `With a weak pair ${place}, fold if the bet exceeds ${WEAK_PAIR_BET_LIMIT}.`;
    case 'callDraw':
      return `With a draw ${place}, fold when your chance to complete it is below the call price${drawOdds}.`;
    case 'callNothing':
      return `With nothing ${place}, fold to a bet.`;
    case 'overfold':
      if (fact.plan === 'raise' || fact.plan === 'bet') return `With ${holding} ${place}, raise instead of folding: a strong hand should make the pot bigger.`;
      if (fact.priceLimitPct !== null && fact.callPricePct !== null) {
        return `With ${holding} ${place}, call instead of folding: the plan calls up to a call price of ${String(fact.priceLimitPct)}%, and this call cost ${String(fact.callPricePct)}%.`;
      }
      return `With ${holding} ${place}, ${PLAN_VERB[fact.plan]} instead of folding${drawOdds}.`;
    case null:
      return `Rule to remember: ${fact.rule}`;
  }
}

/** The hand itself: its kind, the cards, the seat, the result and how many decisions differed from the plan. */
function handLines(facts: HandFacts): string[] {
  return [
    facts.kind === 'table' ? 'Hand type: a hand against the table agents.' : 'Hand type: a hand imported from a hand history.',
    `Your cards: ${facts.cards} (${facts.startingHand}).`,
    facts.seat === '' ? '' : `Your seat: ${facts.seat}.`,
    resultLine(facts),
    `Decisions that differed from the plan: ${String(facts.mistakes)} of ${String(facts.decisions.length)}.`,
  ];
}

/** The decision chosen for the hand's lesson, or null when every decision matched. */
export function lessonDecision(facts: HandFacts): DecisionFact | null {
  const mistakes = mistakesForReview(facts);
  const estimates = mistakes.filter((fact) => fact.chipCost !== null);
  if (estimates.length > 0) {
    return estimates.reduce((largest, current) => (current.chipCost ?? 0) > (largest.chipCost ?? 0) ? current : largest);
  }
  return [...mistakes].sort((a, b) => (b.chipsAtStake ?? 0) - (a.chipsAtStake ?? 0) || a.step - b.step)[0] ?? null;
}

function lessonLine(facts: HandFacts): string {
  const focus = lessonDecision(facts);
  return focus === null ? '' : `Lesson for this hand: ${lessonFor(focus)}`;
}

/** State each decision's estimate without comparing it with a different measure. */
function weightText(fact: DecisionFact): string {
  const details: string[] = [];
  if (fact.chipCost !== null) {
    details.push(`estimated call-versus-fold cost about ${chipsText(fact.chipCost)} if no more bets follow`);
  }
  if (fact.chipsAtStake !== null && fact.chipsAtStake > 0) {
    details.push(`about ${chipsText(fact.chipsAtStake)} put in differently from the plan`);
  }
  return details.length === 0 ? STREET_PLACE[fact.street] : `${STREET_PLACE[fact.street]} (${details.join(' and ')})`;
}

/** The mistakes in the order the coach reviews them. */
function mistakeOrderLine(facts: HandFacts): string {
  const ordered = mistakesForReview(facts);
  if (ordered.length < 2) return '';
  const comparable = ordered.every((fact) => fact.chipCost !== null);
  const label = comparable
    ? 'Estimated call-versus-fold costs, largest first'
    : 'Differences from the plan, shown in hand order';
  return `${label}: ${ordered.map(weightText).join(', ')}.`;
}

const facingBet = (fact: DecisionFact): boolean => fact.oddsBasis.kind === 'bet';

/** What the agents' read changes in this hand: how often a bet from them is a bluff. Empty when it changes nothing here. */
function readMeaningLine(facts: HandFacts): string {
  const read = facts.agentRead;
  if (read === null || !facts.decisions.some((fact) => !fact.matched && facingBet(fact))) return '';
  const bluffs = facts.decisions.find(facingBet)?.oddsBasis;
  if (bluffs?.kind !== 'bet' || bluffs.bluffs === 'some') return '';
  return bluffs.bluffs === 'few'
    ? `What the read means for this hand: the agents read you as "${read.tag}", so they bluff you less, and a bet from them means a pair or better more often.`
    : `What the read means for this hand: the agents read you as "${read.tag}", so they bet into you more often, and more of those bets are bluffs.`;
}

const present = (line: string): boolean => line !== '';

/** Every fact of the hand as plain sentences: the cloud model's only source and the verifier's allow-list. */
export function factLines(facts: HandFacts): string[] {
  return [
    ...handLines(facts),
    ...facts.decisions.map((fact) => decisionLine(fact, facts.kind)),
    mistakeOrderLine(facts),
    lessonLine(facts),
    ...readLines(facts),
    readMeaningLine(facts),
  ].filter(present);
}

/**
 * The facts Gemini Nano gets: the same sentences, cut to what its answer is about, so the small model on
 * the device reads less before it starts writing. Kept: the hand, every decision that differed from the
 * plan (the last decision when none did), the lesson, and the agents' read in one sentence. Left out: the
 * decisions that matched the plan and the read's counts. Gemini Nano's answer is checked against exactly
 * these lines.
 */
export function deviceFactLines(facts: HandFacts): string[] {
  const differed = facts.decisions.filter((fact) => !fact.matched);
  const shown = differed.length > 0 ? differed : facts.decisions.slice(-1);
  const read = facts.agentRead;
  return [
    ...handLines(facts),
    ...shown.map((fact) => decisionLine(fact, facts.kind)),
    mistakeOrderLine(facts),
    lessonLine(facts),
    read === null ? '' : `How the agents read you after ${String(read.handsWatched)} hands: "${read.tag}". What they do about it: ${read.explanation}`,
    readMeaningLine(facts),
  ].filter(present);
}

/** The modeled ranges already named in this hand explanation. */
interface Said {
  bases: Set<string>;
}

function decisionSentence(fact: DecisionFact, kind: HandFacts['kind'], said: Said = { bases: new Set() }): string {
  const facing = fact.toCallChips > 0 ? `, facing ${chipsText(fact.toCallChips)} to call,` : '';
  const action = `${capitalize(placeOf(fact))} you held ${holdingPhrase(fact)}${facing} and ${PLAYED[fact.played]}.`;
  const plan = fact.matched ? 'That matched the plan.' : `The plan was to ${PLAN_VERB[fact.plan]}.`;
  const basis = oddsBasisText(fact.oddsBasis, kind);
  const against = said.bases.has(basis) ? `Against those hands you win ${String(fact.winChancePct)}%` : `Against ${basis}, you win ${String(fact.winChancePct)}%`;
  said.bases.add(basis);
  let odds: string;
  if (fact.callPricePct === null) {
    odds = fact.street === 'preflop' ? '' : ` ${against}.`;
  } else {
    const caveat = oddsCaveat(fact);
    odds =
      caveat === null
        ? ` ${against}, and the call price was ${String(fact.callPricePct)}%.`
        : ` ${against}, ${sideOf(fact.winChancePct, fact.callPricePct)} the call price of ${String(fact.callPricePct)}%. ${capitalize(caveat)}`;
  }
  const ruleText = ruleNumberText(fact);
  const callFoldEstimate =
    fact.chipCost === null
      ? ''
      : fact.played === 'fold'
        ? ` A call would have an estimated net value of about ${chipsText(fact.chipCost)} if no more bets followed.`
        : ` This call is estimated to cost about ${chipsText(fact.chipCost)} if no more bets follow.`;
  return `${action} ${plan}${odds}${ruleText === '' ? '' : ` ${ruleText}`}${callFoldEstimate}`;
}

const LOOSE_START: ReadonlySet<string> = new Set(['limp', 'looseOpen', 'looseCall', 'looseReraise']);
const LOOSE_CALL: ReadonlySet<string> = new Set(['callTopPair', 'callWeakPair', 'callDraw', 'callNothing']);

/** One mistake that led to the next: a pot entered against the chart, then calls the plan folds. */
function linkSentence(mistakes: readonly DecisionFact[]): string {
  const start = mistakes.some((fact) => fact.street === 'preflop' && fact.leak !== null && LOOSE_START.has(fact.leak));
  const calls = mistakes.filter((fact) => fact.leak !== null && LOOSE_CALL.has(fact.leak)).length;
  if (!start || calls === 0) return '';
  return `It started before the flop: entering with a hand the chart folds led to ${calls === 1 ? 'one more call' : `${String(calls)} more calls`} after the flop that the plan folds.`;
}

/** The offline coach: a complete explanation written from the facts alone, with no model. */
export function offlineCoachText(facts: HandFacts): CoachText {
  const mistakes = mistakesForReview(facts);
  const focus = lessonDecision(facts);
  let headline = 'Every decision matched the plan';
  if (focus !== null) {
    if (mistakes.length === 1) {
      headline = `One decision differed from the plan, ${STREET_PLACE[focus.street]}`;
    } else if (mistakes.every((fact) => fact.chipCost !== null)) {
      headline = `${String(mistakes.length)} decisions differed; review ${STREET_PLACE[focus.street]} first`;
    } else {
      headline = `${String(mistakes.length)} decisions differed. This lesson covers ${LESSON_TOPIC[focus.street]}.`;
    }
  }
  const shown = mistakes.length > 0 ? mistakes : facts.decisions.slice(-1);
  const said: Said = { bases: new Set() };
  const read = facts.agentRead;
  const meaning = readMeaningLine(facts).replace('What the read means for this hand: the', 'The');
  const readSentence = mistakes.length === 0 && read !== null ? `The agents read you as "${read.tag}": ${read.explanation}` : meaning;
  const explanation =
    shown.length === 0
      ? 'You made no decision in this hand.'
      : // One paragraph per decision, then the link and the read, each on its own line.
        [...shown.map((fact) => decisionSentence(fact, facts.kind, said)), linkSentence(mistakes), readSentence].filter(present).join('\n');
  const tip = focus !== null ? lessonFor(focus) : 'Keep playing the same way: the plan and your choices agree.';
  return { headline, explanation, tip, questionId: null };
}

/** One number on the coach card, with the sentence its help bubble shows. */
export interface KeyNumber {
  kind: 'price' | 'win' | 'draw' | 'limit' | 'chart' | 'cost';
  /** The number as shown, "Call price 31%". */
  label: string;
  /** A short name of the term, for the help button. */
  term: string;
  help: string;
  /** The whole-percent value the label shows, for the kinds that compare with the call price. */
  pct: number | null;
}

export interface KeyNumbersView {
  /** The round the numbers belong to: "Before the flop", "Flop". */
  street: string;
  numbers: KeyNumber[];
  /** Shown under the numbers when the plan does not follow the chance-to-win-against-price comparison. */
  caveat: string | null;
}

const STREET_LABEL: Record<Street, string> = { preflop: 'Before the flop', flop: 'Flop', turn: 'Turn', river: 'River' };

const LIMIT_WORDS: Record<number, string> = {
  33: 'a bet up to the size of the pot',
  20: `a bet up to ${WEAK_PAIR_BET_LIMIT}`,
  30: 'a bet up to three quarters of the pot',
};

/**
 * The numbers the coach card shows for one decision: the call price, then the number the plan's own rule
 * compared it with (a draw's odds, a price limit, or the chart before the flop), the chance to win against
 * the opponents' likely hands, and the estimated cost. The chance to win is left out, and the reason shown
 * instead, when it sits on the other side of the price from the plan: the card never shows a pair of
 * numbers that argues with its own lesson.
 */
export function keyNumbers(fact: DecisionFact, kind: HandFacts['kind']): KeyNumbersView {
  const numbers: KeyNumber[] = [];
  const price = fact.callPricePct;
  if (price !== null) {
    numbers.push({
      kind: 'price',
      label: `Call price ${String(price)}%`,
      term: 'call price',
      help: `You had to put in ${chipsText(fact.toCallChips)} to play for a pot of ${chipsText(fact.potChips + fact.toCallChips)}: the call cost ${String(price)}% of it.`,
      pct: price,
    });
  }
  if (fact.decidedBy === 'chart' && price !== null) {
    numbers.push({ kind: 'chart', label: `Chart: ${PLAN_VERB[fact.plan]}`, term: 'the chart', help: fact.rule, pct: null });
  }
  if (fact.drawChancePct !== null) {
    numbers.push({
      kind: 'draw',
      label: `Draw odds ${String(fact.drawChancePct)}%`,
      term: 'draw odds',
      help: `Count the cards that complete your draw and multiply by 2 with one card to come, by 4 when you are all-in on the flop: about ${String(fact.drawChancePct)}%. The plan calls when this beats the call price.`,
      pct: fact.drawChancePct,
    });
  }
  if (fact.priceLimitPct !== null) {
    numbers.push({
      kind: 'limit',
      label: `Plan calls up to ${String(fact.priceLimitPct)}%`,
      term: 'the price limit',
      help: `With ${holdingPhrase(fact)} the plan calls ${LIMIT_WORDS[fact.priceLimitPct] ?? 'a small bet'}, a call price of ${String(fact.priceLimitPct)}% at most.`,
      pct: fact.priceLimitPct,
    });
  }
  const caveat = oddsCaveat(fact);
  if (caveat === null) {
    numbers.push({
      kind: 'win',
      label: `Win odds vs ${oddsBasisShort(fact.oddsBasis)} ${String(fact.winChancePct)}%`,
      term: 'win odds',
      help: `Against ${oddsBasisText(fact.oddsBasis, kind)}, your cards win ${String(fact.winChancePct)}% of the time at a showdown (players call this your equity). ${oddsBasisHelp(fact.oddsBasis)}`,
      pct: fact.winChancePct,
    });
  }
  if (fact.chipCost !== null) {
    numbers.push({
      kind: 'cost',
      label: `Call-versus-fold estimate: about ${chipsText(fact.chipCost)}`,
      term: 'call-versus-fold estimate',
      help:
        fact.played === 'fold'
          ? `If calling reaches showdown with no further betting, its estimated net value is about ${chipsText(fact.chipCost)} against this modeled range.`
          : `If this call reaches showdown with no further betting, it is estimated to cost about ${chipsText(fact.chipCost)} compared with folding against this modeled range.`,
      pct: null,
    });
  }
  return {
    street: STREET_LABEL[fact.street],
    numbers,
    caveat:
      caveat === null || price === null
        ? null
        : `Win odds vs ${oddsBasisShort(fact.oddsBasis)}: ${String(fact.winChancePct)}%, ${sideOf(fact.winChancePct, price)} the call price. ${capitalize(caveat)}`,
  };
}
