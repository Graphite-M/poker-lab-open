import { describe, expect, it } from 'vitest';
import { callPrice } from '../core/odds';
import { buildHandFacts } from './facts';
import { nineFiveFacts } from './handFixtures';
import { fixedSyntheticNanoBatch } from './nanoBatch';
import { defaultFollowUpQuestion, deviceLearningChoiceLines, firstActionQuestion, followUpQuestion, learningChoiceLines, learningQuestionChoices, questionSelectionContext, riverPriceGenerationBounds } from './learning';
import { lessonDecision } from './wording';

describe('follow-up questions stay with the hand lesson', () => {
  it('offers Gemini Nano questions about the decision used for the lesson in all five synthetic hands', () => {
    for (const item of fixedSyntheticNanoBatch()) {
      const facts = buildHandFacts(item.record, { kind: 'imported', iterations: 2_000 });
      const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
      expect(focus).toBeDefined();
      expect(firstActionQuestion(facts)?.step).toBe(focus?.step);
      expect(defaultFollowUpQuestion(facts)?.step).toBe(focus?.step);
      const nanoMenu = deviceLearningChoiceLines(facts);
      expect(nanoMenu.length).toBeGreaterThan(0);
      expect(nanoMenu.every((line) => line.startsWith(`decision-${String(focus?.step)}-`))).toBe(true);
      expect(nanoMenu).toEqual(learningChoiceLines(facts));
      for (const choice of learningQuestionChoices(facts)) {
        const question = followUpQuestion(facts, choice.id);
        expect(question, `${item.label}: ${choice.id}`).not.toBeNull();
        expect(question?.step).toBe(focus?.step);
        expect(question?.options.some((option) => option.value === question.answer)).toBe(true);
      }
    }
  });

  it('offers a verified fixed-range river counterfactual on the qualifying Nano demo hands', () => {
    const offered: string[] = [];
    for (const item of fixedSyntheticNanoBatch()) {
      const facts = buildHandFacts(item.record, { kind: 'imported', iterations: 2_000 });
      const choice = learningQuestionChoices(facts).find((entry) => entry.kind === 'riverPrice');
      if (choice === undefined) continue;
      const decision = facts.decisions.find((entry) => entry.step === choice.step);
      const question = followUpQuestion(facts, choice.id);
      if (decision?.riverPriceExercise == null || question === null) throw new Error(`${item.label} has no verified river exercise`);
      offered.push(item.label);

      expect(question.answer).toBe(question.riverPriceResult?.correctAction);
      expect(question.options.map((option) => option.value).sort()).toEqual(['call', 'fold']);
      expect(question.context).toContain('keep the same one-opponent range and win-share estimate at every bet size');
      expect(question.context).toContain(`bet ${String(decision.riverPriceExercise.defaultBetChips)} chips`);
      expect(question.explanation).toContain(`${String(decision.winChancePct)}% ×`);
      expect(question.explanation).toContain(`break-even call price is about ${String(decision.riverPriceExercise.breakEvenCallChips)} chips`);
      expect(question.riverPriceResult).toMatchObject({
        requestedBetChips: null,
        acceptedBetChips: decision.riverPriceExercise.defaultBetChips,
        priceSource: 'fallback',
      });
      const bounds = riverPriceGenerationBounds(facts);
      expect(bounds).toMatchObject({ questionId: choice.id, minBetChips: 10 });
      expect(bounds?.maxBetChips).toBeGreaterThan(10);
      expect(bounds?.betRanges.length).toBeGreaterThan(0);
      const menu = learningChoiceLines(facts).join('\n');
      const allowedPrices = bounds?.betRanges
        .map((range) => range.minChips === range.maxChips ? String(range.minChips) : `${String(range.minChips)}–${String(range.maxChips)}`)
        .join(', ');
      expect(menu).toContain(`allowed sizes ${String(allowedPrices)} chips`);
      expect(menu).not.toContain('break-even call price');
    }

    expect(offered).toEqual(['King-eight', 'Queen-four', 'Jack-three']);
    const kingEight = fixedSyntheticNanoBatch().find((item) => item.label === 'King-eight');
    if (kingEight === undefined) throw new Error('the fixed King-eight demo hand is missing');
    const kingFacts = buildHandFacts(kingEight.record, { kind: 'imported', iterations: 2_000 });
    expect(riverPriceGenerationBounds(kingFacts)?.betRanges).toEqual([
      { minChips: 10, maxChips: 32 },
      { minChips: 40, maxChips: 219 },
      { minChips: 221, maxChips: 860 },
    ]);
  });

  it('grades a requested legal price locally, rejects recorded/near-threshold sizes, and repeats after reload', () => {
    const hand = fixedSyntheticNanoBatch().find((item) => item.label === 'King-eight');
    if (hand === undefined) throw new Error('the fixed King-eight hand is missing');
    const facts = buildHandFacts(hand.record, { kind: 'imported', iterations: 2_000 });
    const choice = learningQuestionChoices(facts).find((entry) => entry.kind === 'riverPrice');
    if (choice === undefined) throw new Error('the King-eight hand has no river-price choice');
    const decision = facts.decisions.find((entry) => entry.step === choice.step);
    if (decision?.riverPriceExercise == null) throw new Error('the King-eight hand has no river-price facts');
    const scenario = decision.riverPriceExercise;
    const callSize = scenario.callRanges[0]?.minChips;
    const foldSize = scenario.foldRanges[0]?.maxChips;
    if (callSize === undefined || foldSize === undefined) throw new Error('the river-price example lacks both safe sides');

    const callQuestion = followUpQuestion(facts, choice.id, callSize);
    const foldQuestion = followUpQuestion(facts, choice.id, foldSize);
    if (callQuestion === null || foldQuestion === null) throw new Error('a requested river price did not build a question');
    expect(callQuestion.answer).toBe('call');
    expect(callQuestion.riverPriceResult).toMatchObject({ requestedBetChips: callSize, acceptedBetChips: callSize, priceSource: 'requested', correctAction: 'call' });
    expect(foldQuestion.answer).toBe('fold');
    expect(foldQuestion.riverPriceResult).toMatchObject({ requestedBetChips: foldSize, acceptedBetChips: foldSize, priceSource: 'requested', correctAction: 'fold' });
    expect(callQuestion.prompt).toContain(`${String(callSize)}-chip river bet`);
    expect(foldQuestion.prompt).toContain(`${String(foldSize)}-chip river bet`);

    const rejected = followUpQuestion(facts, choice.id, scenario.recordedBetChips);
    const fallback = followUpQuestion(facts, choice.id);
    if (rejected === null || fallback === null) throw new Error('a legacy or rejected response did not reach fallback');
    expect(rejected.riverPriceResult).toMatchObject({
      requestedBetChips: scenario.recordedBetChips,
      acceptedBetChips: scenario.defaultBetChips,
      priceSource: 'fallback',
    });
    expect(rejected.prompt).toBe(fallback.prompt);
    expect(rejected.answer).toBe(fallback.answer);
    expect(rejected.explanation).toBe(fallback.explanation);
    expect(rejected.riverPriceResult?.acceptedBetChips).toBe(fallback.riverPriceResult?.acceptedBetChips);

    const reloaded = buildHandFacts(hand.record, { kind: 'imported', iterations: 2_000 });
    expect(followUpQuestion(reloaded, choice.id, callSize)).toEqual(callQuestion);
    expect(followUpQuestion(reloaded, choice.id, foldSize)).toEqual(foldQuestion);

    const smallFacts = {
      ...facts,
      decisions: facts.decisions.map((entry) => entry.step === choice.step
        ? { ...entry, riverPriceExercise: { ...scenario, alternativeBetCount: 7 } }
        : entry),
    };
    expect(riverPriceGenerationBounds(smallFacts)).toBeNull();
    expect(followUpQuestion(smallFacts, choice.id)?.riverPriceResult?.priceSource).toBe('fallback');
  });

  it('offers independent, answerable follow-ups without revealing the call price in their context', () => {
    const facts = nineFiveFacts;
    const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
    if (focus === undefined) throw new Error('the King-eight hand has no focus decision');
    const choices = learningQuestionChoices(facts);
    const priceChoice = choices.find((choice) => choice.kind === 'callPrice');
    const basisChoice = choices.find((choice) => choice.kind === 'oddsBasis');
    if (priceChoice === undefined || basisChoice === undefined) throw new Error('the King-eight hand needs both independent questions');

    const priceQuestion = followUpQuestion(facts, priceChoice.id);
    const basisQuestion = followUpQuestion(facts, basisChoice.id);
    if (priceQuestion === null || basisQuestion === null) throw new Error('a listed question could not be built');
    const expectedPct = Math.round(callPrice(focus.potChips, focus.toCallChips) * 100);

    expect(priceQuestion.id).not.toBe(basisQuestion.id);
    expect(priceQuestion.context).toContain(`${String(focus.potChips)} chips`);
    expect(priceQuestion.context).toContain(`${String(focus.toCallChips)} chips to call`);
    expect(priceQuestion.context).not.toContain('call price');
    expect(priceQuestion.context).not.toContain(`${String(expectedPct)}%`);
    expect(priceQuestion.answer).toBe(String(expectedPct));
    expect(priceQuestion.options.map((option) => option.value)).toHaveLength(3);
    expect(new Set(priceQuestion.options.map((option) => option.value)).size).toBe(3);
    expect(priceQuestion.options.some((option) => option.value === priceQuestion.answer)).toBe(true);
    expect(questionSelectionContext(facts).join(' ')).not.toContain(`${String(expectedPct)}%`);
    expect(basisQuestion.options.some((option) => option.value === basisQuestion.answer)).toBe(true);
    expect(basisQuestion.context).not.toContain(oddsBasisAnswerText(facts));
  });

  it('explains a weak-pair fold with the actual call-price rule', () => {
    const hand = fixedSyntheticNanoBatch().find((item) => item.label === 'Jack-four');
    if (hand === undefined) throw new Error('the fixed Jack-four demo hand is missing');
    const facts = buildHandFacts(hand.record, { kind: 'imported', iterations: 200 });
    const focus = lessonDecision(facts);
    if (focus === null) throw new Error('the Jack-four hand has no lesson decision');
    const choice = learningQuestionChoices(facts).find((entry) => entry.step === focus.step && entry.kind === 'reason');
    if (choice === undefined) throw new Error('the Jack-four lesson has no rule question');
    const question = followUpQuestion(facts, choice.id);

    expect(question?.explanation).toContain('The plan folds here because it calls with a weak pair only when the call price is at most 20%');
    expect(question?.explanation).toContain('here it is 30%');
    expect(question?.explanation).not.toContain('Do not bet');
  });
});

function oddsBasisAnswerText(facts: ReturnType<typeof buildHandFacts>): string {
  const focus = lessonDecision(facts) ?? facts.decisions.at(-1);
  if (focus === undefined) return '';
  switch (focus.oddsBasis.kind) {
    case 'random': return 'Random cards';
    case 'raise': return 'Hands the starting-hand chart raises with';
    case 'bet': return 'Hands that usually bet or raise here';
    case 'entered': return 'Hands the opponents entered the pot with';
  }
}
