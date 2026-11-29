import { describe, expect, it } from 'vitest';
import { analyze } from '../analysis/analyze';
import { DRILL_NAME } from '../text/en';
import { emptyProgress } from '../trainer/progress';
import { HandAnswerCache, type AnswerStorage, type SavedHandAnswer } from './answerCache';
import { explainHand, reviewSession, type CoachEnvironment, type ModelCall, type ModelPort, type ModelReply } from './coach';
import { defaultFollowUpQuestion } from './learning';
import { answerHand } from './handAnswer';
import { bet, bigBlindHand, call, check, fold, nineFiveFacts } from './handFixtures';
import { DEFAULT_COACH_POLICY } from './policy';
import { checkPlanReply } from './replyChecks';
import { aggregateLines, buildSessionAggregate, type StudyPlan } from './sessionReview';
import { offlineCoachText } from './wording';

const VALID_QUESTION_ID = defaultFollowUpQuestion(nineFiveFacts)?.id ?? '';
const CONTRADICTORY_LEGACY_REPLIES = [
  'You called with nothing on the turn. Folding was not the right lesson.',
  'It was wrong to fold with nothing.',
  'The plan recommends folding, but playing through the hand is better.',
] as const;

function stubEnvironment(reply: ModelReply, deviceModel: 'available' | 'unavailable'): { environment: CoachEnvironment; calls: ModelCall[] } {
  const calls: ModelCall[] = [];
  const port: ModelPort = (call) => {
    calls.push(call);
    return Promise.resolve(reply);
  };
  return { calls, environment: { port, policy: DEFAULT_COACH_POLICY, online: () => true, deviceModel: () => deviceModel } };
}

function memoryStorage(): AnswerStorage & { rows: Map<string, unknown> } {
  const rows = new Map<string, unknown>();
  return {
    rows,
    load: (handId) => Promise.resolve(structuredClone(rows.get(handId))),
    save: (entry) => {
      rows.set(entry.handId, structuredClone(entry));
      return Promise.resolve();
    },
  };
}

describe('contradictory legacy coaching is rejected by the actual hand-answer path', () => {
  for (const text of CONTRADICTORY_LEGACY_REPLIES) {
    it(`does not display legacy device prose: ${text}`, async () => {
      const { environment, calls } = stubEnvironment({ source: 'on_device', text: JSON.stringify({ take: text }) }, 'available');
      const answer = await explainHand(nineFiveFacts, environment);
      expect(calls).toHaveLength(1);
      expect(answer.source).toBe('offline');
      expect(answer.offlineCause).toBe('rejected');
      expect(answer.content).toEqual(offlineCoachText(nineFiveFacts));
      expect(JSON.stringify(answer.content)).not.toContain(text);
      expect(answer.content.tip).toContain('fold');
    });

    it(`does not display legacy cloud prose: ${text}`, async () => {
      const { environment } = stubEnvironment({ source: 'in_cloud', text: JSON.stringify({ take: text }) }, 'unavailable');
      const answer = await explainHand(nineFiveFacts, environment, { consented: true });
      expect(answer.source).toBe('offline');
      expect(answer.offlineCause).toBe('rejected');
      expect(JSON.stringify(answer.content)).not.toContain(text);
      expect(answer.content.tip).toContain('fold');
    });
  }
});

describe('the real saved-answer path ignores legacy free-text records', () => {
  it('asks the model again and replaces an old contradictory take with a bounded question ID', async () => {
    const storage = memoryStorage();
    const input = { key: 'nine-five-private-id', build: () => nineFiveFacts, consented: false, asked: true };
    const first = stubEnvironment({ source: 'on_device', text: JSON.stringify({ questionId: VALID_QUESTION_ID }) }, 'available');
    await answerHand(
      input,
      { answers: new HandAnswerCache(storage), environment: () => Promise.resolve(first.environment), now: () => 1 },
    );
    const row = storage.rows.get(input.key) as SavedHandAnswer;
    storage.rows.set(input.key, {
      ...row,
      answer: {
        ...row.answer,
        content: {
          headline: row.answer.content.headline,
          explanation: row.answer.content.explanation,
          tip: row.answer.content.tip,
          take: 'The plan recommends folding, but playing through the hand is better.',
        },
      },
    });

    const next = stubEnvironment({ source: 'on_device', text: JSON.stringify({ questionId: VALID_QUESTION_ID }) }, 'available');
    const reopened = await answerHand(input, { answers: new HandAnswerCache(storage), environment: () => Promise.resolve(next.environment) });
    expect(next.calls).toHaveLength(1);
    expect(reopened.answer.content.questionId).toBe(VALID_QUESTION_ID);
    expect(reopened.answer.content.tip).toBe(offlineCoachText(nineFiveFacts).tip);
    expect(reopened.answer.source).toBe('on_device');
  });
});

describe('a study plan that gives a hand count as a Practice score', () => {
  // 24 saved hands with a loose call each, and no Practice answers at all.
  const hands = Array.from({ length: 24 }, (_, index) =>
    bigBlindHand('9h 5s', [fold, fold, { type: 'raise', to: 30 }, fold, fold, call, check, bet(40), call, check, check, check, check], `loose-${String(index)}`),
  );
  const aggregate = buildSessionAggregate(analyze(hands), hands, emptyProgress());
  const plan: StudyPlan = {
    summary: 'Your biggest pattern is mistakes from the Big Blind.',
    steps: ['Before Flop drill: you got 24 of 24 answers right.', 'After Flop drill: practise weak pairs.', 'Call Price drill: practise calls.'],
  };

  it('is rejected by the plan check', () => {
    expect(aggregate.hands).toBe(24);
    const result = checkPlanReply(plan, aggregateLines(aggregate), aggregate, Object.values(DRILL_NAME));
    expect(result.passed).toBe(false);
    expect(result.problems.map((problem) => problem.kind)).toEqual(['practice']);
  });

  it('is replaced by the rule-book plan when the cloud sends it', async () => {
    const { environment } = stubEnvironment(
      { source: 'in_cloud', text: JSON.stringify({ summary: plan.summary, step1: plan.steps[0], step2: plan.steps[1], step3: plan.steps[2] }) },
      'unavailable',
    );
    const answer = await reviewSession(aggregate, environment, { consented: true });
    expect(answer.source).toBe('offline');
    expect(answer.verification?.passed).toBe(false);
  });
});
