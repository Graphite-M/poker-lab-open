import { seedFrom, type DecisionFact, type HandFacts, type PlanAction } from './facts';
import { oddsBasisText } from './wording';
import { lessonDecision } from './wording';

export type LearningQuestionKind = 'action' | 'reason' | 'callPrice' | 'oddsBasis' | 'riverPrice';

export interface LearningQuestionChoice {
  id: string;
  kind: LearningQuestionKind;
  step: number;
}

export interface LearningQuestionView {
  id: string;
  kind: LearningQuestionKind;
  step: number;
  context: string;
  prompt: string;
  options: readonly { value: string; label: string }[];
  answer: string;
  explanation: string;
}

const STREET: Readonly<Record<DecisionFact['street'], string>> = {
  preflop: 'before the flop',
  flop: 'on the flop',
  turn: 'on the turn',
  river: 'on the river',
};

const ACTION_LABEL: Readonly<Record<PlanAction, string>> = {
  fold: 'Fold',
  check: 'Check',
  call: 'Call',
  bet: 'Bet',
  raise: 'Raise',
};

const PLAN_PRESENT: Readonly<Record<PlanAction, string>> = {
  fold: 'folds',
  check: 'checks',
  call: 'calls',
  bet: 'bets',
  raise: 'raises',
};

const REASON_IDS: readonly DecisionFact['decidedBy'][] = ['chart', 'holding', 'drawOdds', 'priceLimit'];

const PRE_FLOP_SITUATION: Readonly<Record<string, string>> = {
  unopened: 'No one has raised yet.',
  limped: 'Players called the blind, with no raise.',
  facingRaise: 'You are facing a raise.',
  facingReraise: 'You are facing a re-raise.',
};

export function learningQuestionId(step: number, kind: LearningQuestionKind): string {
  return `decision-${String(step)}-${kind}`;
}

export function firstActionQuestion(facts: HandFacts): LearningQuestionView | null {
  const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
  return focus === undefined ? null : buildQuestion(facts, focus, 'action', false);
}

/** Candidate follow-ups all refer to a recorded decision and use a second, distinct question. */
export function learningQuestionChoices(facts: HandFacts): LearningQuestionChoice[] {
  const first = firstActionQuestion(facts);
  if (first === null) return [];

  const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
  if (focus === undefined) return [];

  const choices: LearningQuestionChoice[] = [];
  if (availableReasons(focus).length > 1) choices.push({ id: learningQuestionId(focus.step, 'reason'), kind: 'reason', step: focus.step });
  if (focus.toCallChips > 0 && focus.callPricePct !== null) {
    choices.push({ id: learningQuestionId(focus.step, 'callPrice'), kind: 'callPrice', step: focus.step });
  }
  if (focus.riverPriceExercise != null) {
    choices.push({ id: learningQuestionId(focus.step, 'riverPrice'), kind: 'riverPrice', step: focus.step });
  }
  choices.push({ id: learningQuestionId(focus.step, 'oddsBasis'), kind: 'oddsBasis', step: focus.step });
  return choices;
}

export function learningChoiceLines(facts: HandFacts): string[] {
  return learningQuestionChoices(facts).flatMap((choice) => {
    const decision = facts.decisions.find((entry) => entry.step === choice.step);
    if (decision === undefined) return [];
    return [questionSelectionLine(facts, decision, choice)];
  });
}

/** Both model routes use the same question IDs and selection menu. */
export function deviceLearningChoiceLines(facts: HandFacts): string[] {
  return learningChoiceLines(facts);
}

/** A small context for choosing a follow-up, with the focus decision but no plan or calculated answer. */
export function questionSelectionContext(facts: HandFacts): string[] {
  const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
  if (focus === undefined) return [];
  const lines = [
    `Your cards: ${facts.cards}.`,
    `Focus: ${STREET[focus.street]}${focus.board === '' ? '' : ` on board ${focus.board}`}.`,
  ];
  if (focus.street === 'preflop') {
    const situation = focus.preflopSituation;
    const detail = situation === null || situation === undefined ? '' : `, ${preflopSituationText(situation)}`;
    lines.push(`Spot: ${facts.seat}${detail}.`);
  } else {
    lines.push(`Your hand: ${focus.holding.toLowerCase()}.`);
  }
  lines.push(`Pot: ${String(focus.potChips)} chips.`);
  lines.push(focus.toCallChips > 0 ? `Amount to call: ${String(focus.toCallChips)} chips.` : 'Nothing to call.');
  return lines;
}

export function followUpQuestion(facts: HandFacts, id: string | null): LearningQuestionView | null {
  if (id === null) return null;
  const choice = learningQuestionChoices(facts).find((entry) => entry.id === id);
  if (choice === undefined) return null;
  const decision = facts.decisions.find((entry) => entry.step === choice.step);
  return decision === undefined ? null : buildQuestion(facts, decision, choice.kind, true);
}

export function defaultFollowUpQuestion(facts: HandFacts): LearningQuestionView | null {
  const choice = learningQuestionChoices(facts)[0];
  return choice === undefined ? null : followUpQuestion(facts, choice.id);
}

function questionContext(facts: HandFacts, decision: DecisionFact, includePlanRule: boolean, includeStreet = true): string {
  const parts: string[] = includeStreet ? [STREET[decision.street]] : [];
  if (decision.street === 'preflop') {
    const situation = decision.preflopSituation;
    if (situation !== null && situation !== undefined) parts.push(PRE_FLOP_SITUATION[situation] ?? '');
    if (facts.seat !== '') parts.push(`from ${facts.seat}`);
    parts.push(`your cards ${facts.cards}`);
  } else {
    parts.push(`your cards ${facts.cards}`);
    if (decision.board !== '') parts.push(`board ${decision.board}`);
    parts.push(`${decision.holding.toLowerCase()}`);
  }
  parts.push(`pot ${String(decision.potChips)} chips`);
  parts.push(
    decision.toCallChips > 0
      ? `${String(decision.toCallChips)} chips to call${decision.callPricePct === null ? '' : `, call price ${String(decision.callPricePct)}%`}`
      : 'nothing to call',
  );
  if (decision.street !== 'preflop') {
    parts.push(`chance to win ${String(decision.winChancePct)}% against ${oddsBasisText(decision.oddsBasis, facts.kind)}`);
    if (decision.drawChancePct !== null) parts.push(`chance to complete the draw ${String(decision.drawChancePct)}%`);
    if (includePlanRule && decision.priceLimitPct !== null) parts.push(`the plan's call-price limit is ${String(decision.priceLimitPct)}%`);
  }
  return parts.filter(Boolean).join(', ');
}

function questionSelectionLine(facts: HandFacts, decision: DecisionFact, choice: LearningQuestionChoice): string {
  const topic = choice.kind === 'callPrice'
    ? 'ask for the break-even win share using the pot and call amount'
    : choice.kind === 'oddsBasis'
      ? 'ask which opponent hands the estimate uses'
      : choice.kind === 'riverPrice'
        ? 'ask whether to call or fold at a different legal river price, holding the one-opponent range constant'
      : 'ask which rule determines the plan';
  return `${choice.id}: ${topic}. ${selectionFocusSummary(facts, decision)}`;
}

function selectionFocusSummary(facts: HandFacts, decision: DecisionFact): string {
  const detail = decision.street === 'preflop'
    ? `${facts.seat}, ${decision.preflopSituation ?? 'starting hand'}, ${facts.cards}`
    : `${decision.holding.toLowerCase()}, ${facts.cards}${decision.board === '' ? '' : `, board ${decision.board}`}`;
  const call = decision.toCallChips > 0
    ? ` Pot ${String(decision.potChips)} chips before the call, ${String(decision.toCallChips)} chips to call.`
    : ` Pot ${String(decision.potChips)} chips, with nothing to call.`;
  return `${STREET[decision.street]}. ${detail}.${call}`;
}

function reasonLabel(facts: HandFacts, decision: DecisionFact, reason: DecisionFact['decidedBy']): string {
  switch (reason) {
    case 'chart':
      return `The starting-hand chart for ${facts.seat || 'this seat'} ${preflopSituationText(decision.preflopSituation)}`;
    case 'holding':
      return `The hand you held (${decision.holding.toLowerCase()})`;
    case 'drawOdds':
      return decision.drawChancePct === null || decision.callPricePct === null
        ? 'Draw odds compared with the call price'
        : `Draw chance ${String(decision.drawChancePct)}% compared with call price ${String(decision.callPricePct)}%`;
    case 'priceLimit':
      return decision.priceLimitPct === null || decision.callPricePct === null
        ? 'The plan’s call-price rule'
        : `Call-price limit ${String(decision.priceLimitPct)}% compared with call price ${String(decision.callPricePct)}%`;
  }
}

function preflopSituationText(value: DecisionFact['preflopSituation']): string {
  switch (value) {
    case 'unopened':
      return 'when no one has raised';
    case 'limped':
      return 'after players called the blind';
    case 'facingRaise':
      return 'when facing a raise';
    case 'facingReraise':
      return 'when facing a re-raise';
    case null:
      return 'in this preflop spot';
    case undefined:
      return 'in this preflop spot';
  }
}

function availableReasons(decision: DecisionFact): DecisionFact['decidedBy'][] {
  const reasons = REASON_IDS.filter((reason) => {
    switch (reason) {
      case 'chart':
        return decision.street === 'preflop';
      case 'holding':
        return true;
      case 'drawOdds':
        return decision.drawChancePct !== null && decision.callPricePct !== null;
      case 'priceLimit':
        return decision.priceLimitPct !== null && decision.callPricePct !== null;
    }
  });
  if (!reasons.includes(decision.decidedBy)) reasons.push(decision.decidedBy);
  return reasons;
}

function buildQuestion(facts: HandFacts, decision: DecisionFact, kind: LearningQuestionKind, isFollowUp: boolean): LearningQuestionView {
  if (kind === 'riverPrice') return buildRiverPriceQuestion(facts, decision);

  const context = kind === 'callPrice' || kind === 'oddsBasis'
    ? decisionPriceContext(facts, decision)
    : questionContext(facts, decision, false, !isFollowUp);
  const round = STREET[decision.street];
  const lead = `${round.charAt(0).toUpperCase()}${round.slice(1)}, `;
  if (kind === 'callPrice') return buildCallPriceQuestion(decision, context, isFollowUp ? `${lead}what share of the final pot makes this call break even?` : 'What share of the final pot makes this call break even?');
  if (kind === 'oddsBasis') return buildOddsBasisQuestion(facts, decision, context, isFollowUp ? `${lead}which hands does the lab use to estimate your chance to win here?` : 'Which hands does the lab use to estimate your chance to win here?');
  if (kind === 'reason') {
    return {
      id: learningQuestionId(decision.step, kind),
      kind,
      step: decision.step,
      context: `${context}.`,
      prompt: isFollowUp ? `${lead}which rule determines the plan?` : 'Which rule detail determines the plan here?',
      options: availableReasons(decision).map((value) => ({ value, label: reasonLabel(facts, decision, value) })),
      answer: decision.decidedBy,
      explanation: questionExplanation(decision),
    };
  }

  let actions: PlanAction[];
  if (decision.street !== 'preflop') {
    actions = decision.toCallChips > 0 ? ['fold', 'call', 'raise'] : ['check', 'bet'];
  } else if (decision.preflopSituation === 'facingRaise' || decision.preflopSituation === 'facingReraise') {
    actions = ['fold', 'call', 'raise'];
  } else {
    actions = ['fold', 'raise'];
    if (facts.seat === 'Big Blind') actions.push('check');
    if (decision.preflopSituation === 'limped' && facts.seat !== 'Big Blind') actions.push('call');
  }
  if (!actions.includes(decision.plan)) actions.push(decision.plan);
  return {
    id: learningQuestionId(decision.step, kind),
    kind,
    step: decision.step,
    context: `${context}.`,
    prompt: isFollowUp ? `${lead}what action does the plan choose?` : "What action does this lab's plan choose?",
    options: actions.map((value) => ({ value, label: ACTION_LABEL[value] })),
    answer: decision.plan,
    explanation: questionExplanation(decision),
  };
}

function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10);
}

function riverPriceOptions(facts: HandFacts, decision: DecisionFact): Array<{ value: string; label: string }> {
  const exercise = decision.riverPriceExercise;
  if (exercise == null) return [];
  const actions = [
    { value: 'call', label: 'Call' },
    { value: 'fold', label: 'Fold' },
  ];
  const stableKey = `${facts.cards}:${decision.board}:${String(decision.step)}:${oneDecimal(exercise.testBetChips)}`;
  return seedFrom(stableKey) % 2 === 0 ? actions : actions.reverse();
}

function buildRiverPriceQuestion(facts: HandFacts, decision: DecisionFact): LearningQuestionView {
  const exercise = decision.riverPriceExercise;
  if (exercise == null || decision.street !== 'river' || decision.toCallChips <= 0 || decision.opponentsLeft !== 1) {
    throw new Error('A river price question needs a verified heads-up counterfactual.');
  }

  const potBeforeBet = decision.potChips - decision.toCallChips;
  if (potBeforeBet <= 0) throw new Error('A river price question needs a positive pot before the bet.');
  const range = oddsBasisText(decision.oddsBasis, facts.kind);
  const value = oneDecimal(Math.abs(exercise.callValueChips));
  const sign = exercise.callValueChips > 0 ? '+' : '−';
  return {
    id: learningQuestionId(decision.step, 'riverPrice'),
    kind: 'riverPrice',
    step: decision.step,
    context: [
      `River on board ${decision.board}, your cards ${facts.cards}.`,
      `Pot before the recorded bet ${String(potBeforeBet)} chips; the recorded bet was ${String(decision.toCallChips)} chips.`,
      `Counterfactual: suppose the same opponent instead bet ${oneDecimal(exercise.testBetChips)} chips.`,
      `Against ${range}, the estimated showdown share is ${String(decision.winChancePct)}%.`,
      'For this exercise, keep the same one-opponent range and win-share estimate at every bet size. Assume a call reaches showdown.',
    ].join(' '),
    prompt: `At a ${oneDecimal(exercise.testBetChips)}-chip river bet, which earns more against the fixed range?`,
    options: riverPriceOptions(facts, decision),
    answer: exercise.correctAction,
    explanation: `The pot before the bet is ${oneDecimal(potBeforeBet)} chips and the estimated share is ${String(decision.winChancePct)}%. At ${oneDecimal(exercise.testBetChips)} chips, calling is worth ${sign}${value} chips versus folding (${String(decision.winChancePct)}% × (${oneDecimal(potBeforeBet)} + 2 × ${oneDecimal(exercise.testBetChips)}) − ${oneDecimal(exercise.testBetChips)}). The break-even call price is about ${oneDecimal(exercise.breakEvenCallChips)} chips, so ${exercise.correctAction === 'call' ? 'call' : 'fold'} has the higher estimated value under this fixed-range assumption.`,
  };
}

function buildOddsBasisQuestion(facts: HandFacts, decision: DecisionFact, context: string, prompt: string): LearningQuestionView {
  const basis = decision.oddsBasis.kind;
  const labels: Readonly<Record<DecisionFact['oddsBasis']['kind'], string>> = {
    random: 'Random cards',
    raise: 'Hands the starting-hand chart raises with',
    bet: 'Hands that usually bet or raise here',
    entered: 'Hands the opponents entered the pot with',
  };
  return {
    id: learningQuestionId(decision.step, 'oddsBasis'),
    kind: 'oddsBasis',
    step: decision.step,
    context,
    prompt,
    options: Object.entries(labels).map(([value, label]) => ({ value, label })),
    answer: basis,
    explanation: `The estimate uses ${oddsBasisText(decision.oddsBasis, facts.kind)}.`,
  };
}

function decisionPriceContext(facts: HandFacts, decision: DecisionFact): string {
  return [
    STREET[decision.street],
    `your cards ${facts.cards}`,
    decision.board === '' ? '' : `board ${decision.board}`,
    decision.street === 'preflop' ? `${facts.seat}, ${preflopSituationText(decision.preflopSituation)}` : decision.holding.toLowerCase(),
    `pot before your call ${String(decision.potChips)} chips`,
    decision.toCallChips > 0 ? `${String(decision.toCallChips)} chips to call` : 'nothing to call',
  ].filter(Boolean).join(', ') + '.';
}

function breakEvenOptions(answerPct: number, step: number): Array<{ value: string; label: string }> {
  const values = new Set([answerPct]);
  for (const distance of [10, 20, 5, 30, 40, 1]) {
    for (const candidate of [answerPct - distance, answerPct + distance]) {
      if (candidate >= 0 && candidate <= 100) values.add(candidate);
      if (values.size >= 3) break;
    }
    if (values.size >= 3) break;
  }
  const sorted = [...values].sort((left, right) => left - right);
  const offset = step % sorted.length;
  const order = [...sorted.slice(offset), ...sorted.slice(0, offset)];
  return order.map((value) => ({ value: String(value), label: `${String(value)}%` }));
}

function buildCallPriceQuestion(decision: DecisionFact, context: string, prompt: string): LearningQuestionView {
  const answer = decision.callPricePct;
  if (answer === null || decision.toCallChips <= 0) throw new Error('A break-even call question needs a call amount and a call price.');
  return {
    id: learningQuestionId(decision.step, 'callPrice'),
    kind: 'callPrice',
    step: decision.step,
    context,
    prompt,
    options: breakEvenOptions(answer, decision.step),
    answer: String(answer),
    explanation: `A call breaks even when your share of the final pot matches its cost as a share of that pot. Here the break-even share is ${String(answer)}%.`,
  };
}

function questionExplanation(decision: DecisionFact): string {
  if (decision.street === 'preflop') return decision.rule;
  if (decision.holding === 'weak pair' && decision.toCallChips > 0 && decision.callPricePct !== null && decision.priceLimitPct !== null) {
    const limit = String(decision.priceLimitPct);
    const callPrice = String(decision.callPricePct);
    return decision.plan === 'fold'
      ? `The plan folds here because it calls with a weak pair only when the call price is at most ${limit}%; here it is ${callPrice}%.`
      : `The plan ${PLAN_PRESENT[decision.plan]} here because it calls with a weak pair only when the call price is at most ${limit}%; here it is ${callPrice}%.`;
  }
  return decision.rule;
}
