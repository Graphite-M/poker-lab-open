import { handFactsHash, recheckHandAnswer, type HandAnswerCache } from './answerCache';
import { explainHand, ruleBookAnswer, type CoachAnswer, type CoachEnvironment } from './coach';
import type { AgentReadFact, DecisionFact, HandFacts } from './facts';
import { lessonDecision, offlineCoachText, type CoachText } from './wording';
import { defaultFollowUpQuestion, firstActionQuestion, followUpQuestion, learningChoiceLines, questionSelectionContext, riverPriceGenerationBounds, type LearningQuestionView } from './learning';
import { riverPriceTask } from './prompts';

/**
 * One hand's explanation, start to end: a saved answer for the same facts first, then the coach
 * (models, then the rule-book coach), then saving a fresh model answer. No React here, so the
 * whole path, reopening a hand included, is unit-tested.
 */

/** A next step the player may take after the answer. */
export type CoachOffer = { kind: 'explain' } | { kind: 'sendSummary'; lines: readonly string[] } | { kind: 'retryCloud'; lines: readonly string[] };

export interface HandAnswerInput {
  /** The hand's id: one explanation per hand, saved under it. */
  key: string;
  /**
   * Builds the hand's facts. `savedRead` is the agents' read saved with an earlier answer for this
   * hand (null: none at the time), or undefined when nothing was saved.
   */
  build: (savedRead: AgentReadFact | null | undefined) => HandFacts;
  /** The player tapped to send this hand's focus context to the cloud. */
  consented: boolean;
  /** The player tapped "Explain this hand" on a routine hand. */
  asked: boolean;
  /** The player chose to resend this hand after a cloud failure. */
  retryCloud?: boolean;
}

export interface HandAnswerDeps {
  answers: HandAnswerCache;
  environment: () => Promise<CoachEnvironment>;
  now?: () => number;
  /** Gets the rule-book explanation as soon as the facts exist, to show while a model is asked. */
  onDraft?: (draft: HandDraft) => void;
}

/** The rule-book explanation shown while a model is asked, and the decision its numbers are about. */
export interface HandDraft {
  text: CoachText;
  focus: DecisionFact | null;
  kind: HandFacts['kind'];
  firstCheck: LearningQuestionView | null;
  followUp: LearningQuestionView | null;
}

export interface HandAnswer {
  answer: CoachAnswer<CoachText>;
  offer: CoachOffer | null;
  /** The selected review focus, else the last decision, for its key numbers. */
  focus: DecisionFact | null;
  kind: HandFacts['kind'];
  firstCheck: LearningQuestionView | null;
  followUp: LearningQuestionView | null;
}

function focusOf(facts: HandFacts): DecisionFact | null {
  return lessonDecision(facts) ?? facts.decisions.at(-1) ?? null;
}

/** Every hand-dependent part of the cloud prompt, shown before a hand leaves the device. */
export function sendSummaryPreview(facts: HandFacts): string[] {
  const firstId = firstActionQuestion(facts)?.id ?? '';
  const riverPrice = riverPriceGenerationBounds(facts);
  if (riverPrice !== null) {
    return [...questionSelectionContext(facts), ...riverPriceTask(riverPrice)];
  }
  return [
    ...questionSelectionContext(facts),
    `First check ID: ${firstId}`,
    ...learningChoiceLines(facts),
  ];
}

function maySendFocusToCloud(facts: HandFacts, environment: CoachEnvironment | null): boolean {
  if (
    environment === null || environment.port === null || environment.cloudReady === false ||
    !environment.policy.enabled || !environment.online()
  ) return false;
  return facts.kind === 'imported' || environment.policy.tableHandMode !== 'only_on_device';
}

function offerFor(
  answer: CoachAnswer<CoachText>,
  facts: HandFacts,
  consented: boolean,
  cloudShareAvailable: boolean,
): CoachOffer | null {
  if (answer.cloudRetryAvailable) {
    // Every hand's focus needs a fresh, explicit choice before it may leave the device again.
    if (!consented) return null;
    return { kind: 'retryCloud', lines: sendSummaryPreview(facts) };
  }
  if (answer.offlineCause === 'routine') return { kind: 'explain' };
  // Gemini Nano or the rule-book coach answered first. The player may review this exact focus context before one cloud call.
  if (consented || !cloudShareAvailable) return null;
  if (answer.offlineCause !== 'deviceMissing' && answer.offlineCause !== 'rejected' && answer.offlineCause !== 'needsConsent') return null;
  return { kind: 'sendSummary', lines: sendSummaryPreview(facts) };
}

export async function answerHand(input: HandAnswerInput, deps: HandAnswerDeps, signal?: AbortSignal): Promise<HandAnswer> {
  const saved = await deps.answers.find(input.key);
  const facts = input.build(saved?.agentRead);
  signal?.throwIfAborted();
  const factsHash = handFactsHash(facts);
  if (saved !== null && saved.factsHash === factsHash && recheckHandAnswer(saved.answer, facts).passed) {
    const content: CoachText = {
      ...offlineCoachText(facts),
      questionId: saved.answer.content.questionId,
      ...(saved.answer.content.betChips === undefined ? {} : { betChips: saved.answer.content.betChips }),
    };
    const firstCheck = firstActionQuestion(facts);
    return {
      answer: { ...saved.answer, content, savedAt: saved.savedAt },
      offer: null,
      focus: focusOf(facts),
      kind: facts.kind,
      firstCheck,
      followUp: followUpQuestion(facts, content.questionId, content.betChips) ?? defaultFollowUpQuestion(facts),
    };
  }
  deps.onDraft?.({
    text: offlineCoachText(facts),
    focus: focusOf(facts),
    kind: facts.kind,
    firstCheck: firstActionQuestion(facts),
    followUp: defaultFollowUpQuestion(facts),
  });
  let answer: CoachAnswer<CoachText>;
  let environment: CoachEnvironment | null = null;
  try {
    environment = await deps.environment();
    answer = await explainHand(facts, environment, { consented: input.consented, asked: input.asked, retryCloud: input.retryCloud }, signal);
  } catch (error) {
    // Leaving the hand stops here; any other failure around the models still gets the rule-book coach.
    if (signal?.aborted === true) throw error;
    answer = ruleBookAnswer(offlineCoachText(facts), 'The AI part of the app did not respond. The rule-book coach explained this hand.');
  }
  if (answer.source !== 'offline') {
    await deps.answers.keep({ handId: input.key, factsHash, savedAt: (deps.now ?? Date.now)(), agentRead: facts.agentRead, answer });
  }
  return {
    answer,
    offer: offerFor(answer, facts, input.consented, maySendFocusToCloud(facts, environment)),
    focus: focusOf(facts),
    kind: facts.kind,
    firstCheck: firstActionQuestion(facts),
    followUp: followUpQuestion(facts, answer.content.questionId, answer.content.betChips) ?? defaultFollowUpQuestion(facts),
  };
}
