import type { HandFacts } from './facts';
import type { SessionAggregate, StudyPlan } from './sessionReview';
import {
  allowedFromFacts,
  checkLabels,
  checkLossClaims,
  checkPattern,
  checkPlanBindings,
  checkSteps,
  verifyText,
  type PlanBindings,
  type VerificationProblem,
  type VerificationResult,
} from './verifier';
import { followUpQuestion, learningQuestionChoices, riverPriceGenerationBounds } from './learning';
import type { CoachText } from './wording';

/**
 * The one check every model answer goes through before anyone sees it, the same for a fresh answer
 * (`coach.ts`) and for a saved one shown again (`answerCache.ts`). Both model routes receive the same
 * compact focus context and question menu.
 */

const result = (problems: VerificationProblem[]): VerificationResult => ({ passed: problems.length === 0, problems });

/**
 * The model selects a focus only. The app renders all question text and answers from the hand facts.
 */
export function checkHandReply(content: CoachText, facts: HandFacts): VerificationResult {
  const allowed = learningQuestionChoices(facts).some((choice) => choice.id === content.questionId);
  if (!allowed) return result([{ kind: 'question', found: content.questionId ?? '' }]);
  const bounds = riverPriceGenerationBounds(facts);
  if (bounds === null) {
    return content.betChips === undefined ? result([]) : result([{ kind: 'betPrice', found: 'price was not requested for this focus' }]);
  }
  if (content.questionId !== bounds.questionId || !Number.isSafeInteger(content.betChips)) {
    return result([{ kind: 'betPrice', found: 'missing or invalid integer price' }]);
  }
  const question = followUpQuestion(facts, content.questionId, content.betChips);
  return question?.riverPriceResult?.priceSource === 'requested'
    ? result([])
    : result([{ kind: 'betPrice', found: 'price was outside the locally checked range' }]);
}

/** What each number of a study plan may mean: Practice records by drill, counts by pattern, and the totals. */
function planBindings(aggregate: SessionAggregate, drills: readonly string[]): PlanBindings {
  return {
    drills,
    scores: aggregate.mistakes.map((mistake) => ({
      drill: mistake.practice.drill,
      topic: mistake.practice.topic,
      answered: mistake.practice.answered,
      correct: mistake.practice.correct,
    })),
    patterns: aggregate.mistakes.map((mistake) => ({
      drill: mistake.practice.drill,
      counts: [mistake.count, mistake.hands, ...[...mistake.seats, ...mistake.rounds, ...mistake.handKinds].map((pattern) => pattern.count)],
    })),
    totals: [
      aggregate.hands,
      aggregate.tableHands,
      aggregate.importedHands,
      aggregate.decisions,
      aggregate.looseStarts,
      aggregate.linkedCalls,
      aggregate.mistakes.length,
      aggregate.mistakes.reduce((sum, mistake) => sum + mistake.count, 0),
      ...aggregate.seats.map((seat) => seat.hands),
    ],
  };
}

/** Checks a study plan against the totals it was written from. */
export function checkPlanReply(plan: StudyPlan, lines: readonly string[], aggregate: SessionAggregate, drills: readonly string[]): VerificationResult {
  const fields = [plan.summary, ...plan.steps];
  const loss = {
    results: [aggregate.netChips, ...aggregate.mistakes.map((mistake) => mistake.chips), ...aggregate.seats.map((seat) => seat.chips)]
      .filter((chips) => chips < 0)
      .map((chips) => -chips),
    costs: [],
  };
  const problems: VerificationProblem[] = [
    ...verifyText(fields, allowedFromFacts(lines, [])).problems,
    ...fields.flatMap((field) => [...checkLossClaims(field, loss), ...checkLabels(field)]),
    ...fields.flatMap((field) => checkPlanBindings(field, planBindings(aggregate, drills))),
    ...checkSteps(plan.steps, drills),
    ...checkPattern(plan.summary, aggregate.patternTerms),
  ];
  return result(problems);
}
