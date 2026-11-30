import { describe, expect, it } from 'vitest';
import { analyze } from '../analysis/analyze';
import { syntheticDemoHistory } from '../analysis/demoHistory';
import { readHandFile } from '../analysis/importHands';
import { DRILL_NAME } from '../text/en';
import { emptyProgress, recordAnswer } from '../trainer/progress';
import { mistakesForReview } from './facts';
import { aceKingFacts, bet, bigBlindHand, call, check, fold, nineFiveFacts } from './handFixtures';
import { checkHandReply, checkPlanReply } from './replyChecks';
import { defaultFollowUpQuestion, deviceLearningChoiceLines, firstActionQuestion, followUpQuestion, learningChoiceLines, learningQuestionChoices, learningQuestionId } from './learning';
import { aggregateLines, buildSessionAggregate, offlineStudyPlan } from './sessionReview';
import { factLines, offlineCoachText } from './wording';

const kinds = (result: { problems: { kind: string }[] }): string[] => [...new Set(result.problems.map((problem) => problem.kind))];

describe('first check and model-selected follow-up', () => {
  it('uses the highest estimated call-versus-fold difference and context available at that decision', () => {
    const question = firstActionQuestion(nineFiveFacts);
    expect(question).toMatchObject({ kind: 'action', step: 5, answer: 'fold' });
    expect(question?.context).toContain('on the turn');
    expect(question?.context).toContain('9♥ 5♠');
    expect(question?.context).toContain('board K♠ 7♥ 2♦ 3♠');
    expect(question?.context).not.toContain('8♠');
    expect(question?.context).toContain('pot');
    expect(question?.context).toContain('call price');
    expect(question?.context).not.toContain("plan's call-price limit");
    expect(question?.prompt).not.toContain('fold');
    const turn = nineFiveFacts.decisions.find((decision) => decision.street === 'turn');
    if (turn === undefined) throw new Error('test hand has no turn decision');
    const guidedDecision = {
      ...turn,
      matched: false,
      holding: 'weak pair',
      decidedBy: 'priceLimit' as const,
      drawChancePct: null,
      callPricePct: 30,
      priceLimitPct: 22,
    };
    const guidedFacts = { ...nineFiveFacts, decisions: [guidedDecision] };
    const guided = followUpQuestion(guidedFacts, learningQuestionId(turn.step, 'reason'));
    expect(guided?.context).not.toContain("plan's call-price limit is 22%");
    expect(guided?.options.some((option) => option.value === 'priceLimit')).toBe(true);
    expect(guided?.options.some((option) => option.value === '0')).toBe(false);
  });

  it('offers multiple distinct questions tied to real decisions and a compact Nano menu', () => {
    const choices = learningQuestionChoices(nineFiveFacts);
    expect(choices.map((choice) => choice.kind)).toEqual(['callPrice', 'oddsBasis']);
    expect(new Set(choices.map((choice) => choice.id)).size).toBe(choices.length);
    expect(choices.every((choice) => choice.step === firstActionQuestion(nineFiveFacts)?.step)).toBe(true);
    const menu = learningChoiceLines(nineFiveFacts);
    expect(deviceLearningChoiceLines(nineFiveFacts)).toEqual(menu);
    expect(menu).toHaveLength(choices.length);
    expect(menu.join('\n')).toContain('break-even win share');
    expect(menu.join('\n').length).toBeLessThan(1_600);
    expect(defaultFollowUpQuestion(nineFiveFacts)?.id).toBe(choices[0]?.id);
  });

  it('accepts only a follow-up ID from this hand, never arbitrary or first-check prose', () => {
    const choices = learningQuestionChoices(nineFiveFacts);
    const valid = { ...offlineCoachText(nineFiveFacts), questionId: choices[0]?.id ?? null };
    expect(checkHandReply(valid, nineFiveFacts).problems).toEqual([]);
    expect(kinds(checkHandReply({ ...valid, questionId: 'decision-99-action' }, nineFiveFacts))).toEqual(['question']);
    expect(kinds(checkHandReply({ ...valid, questionId: firstActionQuestion(nineFiveFacts)?.id ?? null }, nineFiveFacts))).toEqual(['question']);
    expect(kinds(checkHandReply({ ...valid, questionId: null }, nineFiveFacts))).toEqual(['question']);
  });

  it('does not compare an estimated chip cost with chips put in differently from the plan', () => {
    const [unpriced, estimated] = aceKingFacts.decisions;
    if (unpriced === undefined || estimated === undefined) throw new Error('test hand has no decisions');
    const facts = {
      ...aceKingFacts,
      decisions: [
        { ...unpriced, matched: false, chipCost: null, chipsAtStake: 20 },
        { ...estimated, matched: false, chipCost: 13, chipsAtStake: 5 },
      ],
    };
    expect(mistakesForReview(facts).map((decision) => [decision.step, decision.chipCost, decision.chipsAtStake])).toEqual([
      [unpriced.step, null, 20],
      [estimated.step, 13, 5],
    ]);
  });

  it('keeps unpriced differences in hand order instead of ranking amount put in', () => {
    const [first, second] = aceKingFacts.decisions;
    if (first === undefined || second === undefined) throw new Error('test hand has no decisions');
    const facts = {
      ...aceKingFacts,
      decisions: [
        { ...first, matched: false, chipCost: null, chipsAtStake: 25 },
        { ...second, matched: false, chipCost: null, chipsAtStake: 10 },
      ],
    };
    expect(mistakesForReview(facts).map((decision) => decision.chipsAtStake)).toEqual([25, 10]);
  });

  it('does not call a mixed list of estimates and amounts put in differently the costliest', () => {
    const line = factLines(nineFiveFacts).find((value) => value.startsWith('Differences from the plan'));
    expect(line).toBeDefined();
    expect(line).toContain('shown in hand order');
    expect(line).not.toContain('costliest');
    expect(line).not.toContain('largest first');
  });

  it('labels the selected lesson without ranking mixed-metric differences', () => {
    const mistakes = mistakesForReview(nineFiveFacts);
    expect(mistakes.some((fact) => fact.chipCost === null)).toBe(true);
    expect(mistakes.some((fact) => fact.chipCost !== null)).toBe(true);
    expect(mistakes.map((fact) => fact.street)).toEqual(['preflop', 'flop', 'turn']);

    const headline = offlineCoachText(nineFiveFacts).headline;
    expect(headline).toBe('3 decisions differed. This lesson covers the turn.');
    expect(headline).not.toContain('first');
  });

  it('omits rule alternatives whose needed price or draw numbers are unavailable', () => {
    const facts = {
      ...aceKingFacts,
      decisions: aceKingFacts.decisions.map((decision) =>
        decision.street === 'preflop'
          ? decision
          : { ...decision, callPricePct: null, drawChancePct: null, priceLimitPct: null, decidedBy: 'holding' as const },
      ),
    };
    const postflop = facts.decisions.find((decision) => decision.street !== 'preflop');
    if (postflop === undefined) throw new Error('test hand has no post-flop decision');
    expect(followUpQuestion(facts, learningQuestionId(postflop.step, 'reason'))).toBeNull();
    expect(deviceLearningChoiceLines(facts).join('\n')).not.toContain('0%');
  });
});

describe('the session study plan', () => {
  const looseCalls = [0, 1, 2].map((index) =>
    bigBlindHand(
      ['9h 5s', '8d 3c', 'Qc 6d'][index] ?? '9h 5s',
      [fold, fold, { type: 'raise', to: 30 }, fold, fold, call, check, bet(40), call, check, check, check, check],
      `loose-${String(index)}`,
    ),
  );
  const progress = recordAnswer(recordAnswer(emptyProgress(), 'preflop', 'facingRaise:bb', false), 'preflop', 'facingRaise:bb', true);
  const aggregate = buildSessionAggregate(analyze(looseCalls), looseCalls, progress);
  const lines = aggregateLines(aggregate);
  const drills = Object.values(DRILL_NAME);

  it('finds the pattern, the linked mistake and the actual Practice score', () => {
    const looseCall = aggregate.mistakes.find((mistake) => mistake.id === 'looseCall');
    expect(looseCall).toMatchObject({ count: 3, seats: [{ name: 'Big Blind', count: 3 }], handKinds: [{ name: 'different-suit hands', count: 3 }] });
    expect(looseCall?.practice).toEqual({ drill: 'Before Flop', topic: 'Facing Raise · Big Blind', answered: 2, correct: 1 });
    expect(aggregate).toMatchObject({ looseStarts: 3, linkedCalls: 3 });
    expect(lines.join('\n')).toContain('Practice: the Before Flop drill, topic "Facing Raise · Big Blind", where you have 1 of 2 answers right.');
    expect(lines.join('\n')).toContain('Linked: in 3 of the 3 hands where you entered a pot the chart stays out of, you also called a bet after the flop that the plan folds.');
    expect(aggregate.patternTerms).toContain('Big Blind');
  });

  it('rejects a plan that only repeats totals or uses internal labels', () => {
    const steps: [string, string, string] = [
      'For Mistake 1, with two pair or better, bet about two thirds of the pot on every round and use the After Flop practice drill.',
      'Practise the Before Flop drill.',
      'Practise the Call Price drill.',
    ];
    const restating = { summary: 'You made 3 mistakes by calling raises with weak hands in 3 hands. This shows you need to focus on folding weak hands.', steps };
    expect(kinds(checkPlanReply(restating, lines, aggregate, drills))).toEqual(['label', 'restate']);
  });

  it('accepts a plan that names the pattern and its real counts', () => {
    const plan = {
      summary: 'All 3 of your loose calls came from the Big Blind with different-suit hands, and each time you then called again after the flop. The leak starts with the starting hand.',
      steps: [
        'Before Flop drill, topic "Facing Raise · Big Blind": you called raises there 3 times; you have 1 of 2 right so far, so practise until folding these hands is automatic.',
        'After Flop drill: fold a hand with nothing to a bet.',
        'Call Price drill: compare your draw odds with the call price.',
      ] as [string, string, string],
    };
    expect(checkPlanReply(plan, lines, aggregate, drills).problems).toEqual([]);
  });
});

describe('study plan counts keep their meaning', () => {
  const looseCalls = [0, 1, 2].map((index) =>
    bigBlindHand(
      ['9h 5s', '8d 3c', 'Qc 6d'][index] ?? '9h 5s',
      [fold, fold, { type: 'raise', to: 30 }, fold, fold, call, check, bet(40), call, check, check, check, check],
      `bound-${String(index)}`,
    ),
  );
  const drills = Object.values(DRILL_NAME);
  const noPractice = buildSessionAggregate(analyze(looseCalls), looseCalls, emptyProgress());
  const practised = buildSessionAggregate(
    analyze(looseCalls),
    looseCalls,
    recordAnswer(recordAnswer(emptyProgress(), 'preflop', 'facingRaise:bb', false), 'preflop', 'facingRaise:bb', true),
  );
  const planWith = (summary: string, first: string): { summary: string; steps: [string, string, string] } => ({
    summary,
    steps: [first, 'After Flop drill: practise folding weak pairs.', 'Call Price drill: practise calls.'],
  });
  const summary = 'Your biggest pattern is mistakes from the Big Blind.';
  const kindsFor = (plan: ReturnType<typeof planWith>, aggregate: typeof noPractice): string[] =>
    kinds(checkPlanReply(plan, aggregateLines(aggregate), aggregate, drills));

  it('accepts the unpractised-topic count from the app’s synthetic public demo', () => {
    const demoRecords = readHandFile(syntheticDemoHistory()).records;
    const demoAggregate = buildSessionAggregate(analyze(demoRecords), demoRecords, emptyProgress());
    const basePlan = offlineStudyPlan(demoAggregate);
    const steps: [string, string, string] = [...basePlan.steps];
    const practiceStep = steps.findIndex((step) => step.includes('topic "Facing Raise · Big Blind"'));
    if (practiceStep < 0) throw new Error('the synthetic demo has no Big Blind Practice topic');
    steps[practiceStep] = `${steps[practiceStep]} The Practice record for this topic is 0 answers.`;
    expect(demoAggregate.mistakes.find((mistake) => mistake.practice.topic === 'Facing Raise · Big Blind')?.practice)
      .toMatchObject({ answered: 0, correct: 0 });
    expect(checkPlanReply({ summary: basePlan.summary, steps }, aggregateLines(demoAggregate), demoAggregate, drills).problems).toEqual([]);
  });

  it('rejects a Practice score when no Practice answers exist', () => {
    expect(noPractice.mistakes.every((mistake) => mistake.practice.answered === 0)).toBe(true);
    expect(kindsFor(planWith(summary, 'Before Flop drill: you got 3 of 3 answers right.'), noPractice)).toEqual(['practice']);
    expect(kindsFor(planWith(summary, 'Before Flop drill: you have 100% right.'), noPractice)).toEqual(['practice']);
  });

  it('accepts zero recorded Practice answers as a count, not as a score or mistake count', () => {
    expect(noPractice.mistakes.every((mistake) => mistake.practice.answered === 0)).toBe(true);
    const withZeroAnswerCount = planWith(
      summary,
      'Before Flop drill, topic "Facing Raise · Big Blind": you have not practised this topic yet (0 answers). You called raises there 3 times in 3 hands.',
    );
    expect(kindsFor(withZeroAnswerCount, noPractice)).toEqual([]);
    expect(kindsFor(planWith(summary, 'Before Flop drill, topic "Facing Raise · Big Blind": you answered 0 questions on this topic.'), noPractice)).toEqual([]);
    expect(kindsFor(planWith(summary, 'Before Flop drill, topic "Facing Raise · Big Blind": 0 of 0 answers right.'), noPractice)).toEqual(['practice']);
    expect(kindsFor(planWith(summary, 'Before Flop drill, topic "Facing Raise · Big Blind": 0 answers right.'), noPractice)).toEqual(['practice']);
    expect(kindsFor(planWith(summary, 'Before Flop drill, topic "Facing Raise · Big Blind": you have 0 answers and made 2 mistakes.'), noPractice)).toContain('count');
  });

  it('requires a Practice score to match the drill named by the step', () => {
    expect(kindsFor(planWith(summary, 'Before Flop drill: you have 1 of 2 answers right.'), practised)).toEqual([]);
    expect(kindsFor(planWith(summary, 'Before Flop drill: you have 2 of 2 answers right.'), practised)).toEqual(['practice']);
    expect(kindsFor(planWith(summary, 'After Flop drill: you have 1 of 2 answers right.'), practised)).toEqual(['practice']);
  });

  it('requires hand counts to match the pattern', () => {
    expect(kindsFor(planWith(summary, 'Before Flop drill: you called raises there 3 times.'), practised)).toEqual([]);
    expect(kindsFor(planWith(summary, 'Before Flop drill: you called raises there 2 times.'), practised)).toEqual(['count']);
  });
});
