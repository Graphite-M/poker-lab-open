import { handFactsHash, recheckHandAnswer, type HandAnswerCache } from './answerCache';
import { explainHand, ruleBookAnswer, type CoachAnswer, type CoachEnvironment } from './coach';
import type { AgentReadFact, DecisionFact, HandFacts } from './facts';
import { lessonDecision, offlineCoachText, type CoachText } from './wording';
import { defaultFollowUpQuestion, firstActionQuestion, followUpQuestion, learningChoiceLines, questionSelectionContext, type LearningQuestionView } from './learning';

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
  /** The player tapped to send this imported hand's focus context to the cloud. */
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

/** Every hand-dependent part of the cloud prompt, shown before an imported hand leaves the device. */
export function sendSummaryPreview(facts: HandFacts): string[] {
  const firstId = firstActionQuestion(facts)?.id ?? '';
  return [...questionSelectionContext(facts), `First check ID: ${firstId}`, ...learningChoiceLines(facts)];
}

function offerFor(answer: CoachAnswer<CoachText>, facts: HandFacts, consented: boolean): CoachOffer | null {
  if (answer.cloudRetryAvailable) {
    // Real hand histories still need a fresh, explicit choice before the same focus details leave the device again.
    if (facts.kind === 'imported' && !consented) return null;
    return { kind: 'retryCloud', lines: sendSummaryPreview(facts) };
  }
  if (answer.offlineCause === 'routine') return { kind: 'explain' };
  // Before the tap only Gemini Nano may read an imported hand: when it is missing or its focus was rejected, the player may send its focus context.
  if (facts.kind !== 'imported' || consented) return null;
  if (answer.offlineCause !== 'deviceMissing' && answer.offlineCause !== 'rejected') return null;
  return { kind: 'sendSummary', lines: sendSummaryPreview(facts) };
}

export async function answerHand(input: HandAnswerInput, deps: HandAnswerDeps, signal?: AbortSignal): Promise<HandAnswer> {
  const saved = await deps.answers.find(input.key);
  const facts = input.build(saved?.agentRead);
  signal?.throwIfAborted();
  const factsHash = handFactsHash(facts);
  if (saved !== null && saved.factsHash === factsHash && recheckHandAnswer(saved.answer, facts).passed) {
    const content: CoachText = { ...offlineCoachText(facts), questionId: saved.answer.content.questionId };
    const firstCheck = firstActionQuestion(facts);
    return {
      answer: { ...saved.answer, content, savedAt: saved.savedAt },
      offer: null,
      focus: focusOf(facts),
      kind: facts.kind,
      firstCheck,
      followUp: followUpQuestion(facts, content.questionId) ?? defaultFollowUpQuestion(facts),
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
  try {
    const env = await deps.environment();
    answer = await explainHand(facts, env, { consented: input.consented, asked: input.asked, retryCloud: input.retryCloud }, signal);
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
    offer: offerFor(answer, facts, input.consented),
    focus: focusOf(facts),
    kind: facts.kind,
    firstCheck: firstActionQuestion(facts),
    followUp: followUpQuestion(facts, answer.content.questionId) ?? defaultFollowUpQuestion(facts),
  };
}
