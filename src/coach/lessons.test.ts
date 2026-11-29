import { describe, expect, it } from 'vitest';
import { analyze } from '../analysis/analyze';
import { explainHand, type CoachEnvironment, type ModelReply } from './coach';
import { buildHandFacts } from './facts';
import { fixedSyntheticNanoBatch } from './nanoBatch';
import { defaultFollowUpQuestion } from './learning';
import { DEFAULT_COACH_POLICY } from './policy';
import { sampleAcesHand, sampleTableHand } from './sampleHand';
import { aggregateLines, buildSessionAggregate, offlineStudyPlan } from './sessionReview';
import { checkLessonAction, checkSteps } from './verifier';
import { factLines, lessonFor, oddsCaveat, offlineCoachText } from './wording';

const aces = sampleAcesHand();
const youCallRaises = {
  summary: {
    enabled: true,
    tag: 'You call raises',
    explanation: 'You called many raises before the flop, so the agents bluff less and bet bigger with good hands. Believe their big bets after the flop.',
    handsTracked: 14,
    postflopFoldPct: 20,
    preflopFoldPct: 40,
    postflopAggressionPct: 30,
  },
  tendencies: { heroFoldPost: 1, heroFaceBetPost: 5, heroFoldPre: 2, heroFaceRaisePre: 9, heroBetRaisePost: 3, heroActPost: 9, handsTracked: 14 },
};
const acesFacts = buildHandFacts(aces, { kind: 'table', iterations: 300, agentRead: youCallRaises });

const reply = (): ModelReply => ({
  source: 'in_cloud',
  text: JSON.stringify({ questionId: defaultFollowUpQuestion(acesFacts)?.id ?? '' }),
});
const legacyReply = (take: string): ModelReply => ({
  source: 'in_cloud',
  text: JSON.stringify({ take }),
});
const env = (answer: ModelReply): CoachEnvironment => ({
  port: () => Promise.resolve(answer),
  policy: DEFAULT_COACH_POLICY,
  online: () => true,
  deviceModel: () => 'unavailable',
});

describe('the app authors the lesson and Gemini selects the practice focus', () => {
  it('reads the aces hand as one missed re-raise', () => {
    expect(acesFacts.mistakes).toBe(1);
    expect(acesFacts.decisions[0]).toMatchObject({ street: 'preflop', played: 'call', plan: 'raise', leak: 'missedReraise' });
    expect(acesFacts.decisions[1]).toMatchObject({ street: 'flop', played: 'bet', matched: true });
  });

  it('gives the re-raise lesson, not the agents\' read, even when the agents read "You call raises"', () => {
    const lesson = 'Against a raise, re-raise with a pair of aces instead of just calling.';
    const missed = acesFacts.decisions.find((decision) => !decision.matched);
    expect(missed === undefined ? '' : lessonFor(missed)).toBe(lesson);
    expect(offlineCoachText(acesFacts).tip).toBe(lesson);
    expect(factLines(acesFacts)).toContain(`Lesson for this hand: ${lesson}`);
  });

  it('rejects legacy free prose that tries to reverse this lesson', async () => {
    const answer = await explainHand(acesFacts, env(legacyReply('You only called. Fold weak hands to raises in your next hands.')), { consented: true });
    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('rejected');
    expect(answer.content.tip).toBe('Against a raise, re-raise with a pair of aces instead of just calling.');
  });

  it('accepts a valid question ID while keeping the authored lesson unchanged', async () => {
    const answer = await explainHand(acesFacts, env(reply()), { consented: true });
    expect(answer.source).toBe('in_cloud');
    expect(answer.content.tip).toBe('Against a raise, re-raise with a pair of aces instead of just calling.');
  });

  it('checks tips by their action and leaves hands without a mistake alone', () => {
    expect(checkLessonAction('You only called. Re-raise your aces.', 'raise')).toEqual([]);
    expect(checkLessonAction('You only called. Fold weak hands to bets.', 'raise')).toHaveLength(1);
    expect(checkLessonAction('You only called. Play tighter.', 'raise')).toHaveLength(1);
    expect(checkLessonAction('Keep playing the same way.', null)).toEqual([]);
  });
});

describe('the rule-book coach never argues with its own plan', () => {
  it('measures the weak pair against the hands that bet, and names the plan\'s price limit', () => {
    const table = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 300 });
    const flopCall = table.decisions[1];
    expect(flopCall).toMatchObject({ street: 'flop', played: 'call', plan: 'fold' });
    const text = offlineCoachText(table).explanation;
    expect(text).toContain('Against the hands that usually bet here (a pair or better, a draw, and some bluffs), you win');
    expect(text).toContain('The plan calls with a weak pair up to a call price of 20%.');
    expect(text).not.toContain('random cards');
  });

  it('repeats the weak-pair price limit on the turn when equal showdown odds could look like a call', () => {
    const hand = fixedSyntheticNanoBatch().find((item) => item.label === 'Queen-five');
    if (hand === undefined) throw new Error('the fixed Queen-five demo hand is missing');
    const facts = buildHandFacts(hand.record, { kind: 'imported', iterations: 2_000 });
    const turn = facts.decisions.find((decision) => decision.street === 'turn' && !decision.matched);
    if (turn === undefined) throw new Error('the Queen-five hand has no turn mistake');
    expect(turn).toMatchObject({ winChancePct: 27, callPricePct: 27, priceLimitPct: 20, plan: 'fold' });

    const paragraphs = offlineCoachText(facts).explanation.split('\n');
    const flopLine = paragraphs.find((line) => line.startsWith('On the flop'));
    const turnLine = paragraphs.find((line) => line.startsWith('On the turn'));
    const limit = 'The plan calls with a weak pair up to a call price of 20%.';
    expect(flopLine).toContain(limit);
    expect(turnLine).toContain('you win 27%, and the call price was 27%.');
    expect(turnLine).toContain(limit);
  });

  it('explains, instead of hiding, a plan that folds although the chance beats the price', () => {
    const table = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 300 });
    const flop = table.decisions[1];
    if (flop === undefined) throw new Error('no flop decision');
    // The same decision with a chance above the price: the sentence keeps the numbers and gives the plan's reason.
    const loose = { ...flop, winChancePct: 40, oddsAgreeWithPlan: false };
    const sentence = offlineCoachText({ ...table, decisions: [table.decisions[0], loose, table.decisions[2]].flatMap((fact) => (fact === undefined ? [] : [fact])) }).explanation;
    expect(sentence).toContain('above the call price of 28%. The lab calls with a weak pair only at call prices up to 20%; here the price is 28%.');
    expect(sentence).not.toContain('usually follow');
    expect(sentence).not.toContain('closer than the rule makes it look');
  });

  it('explains the turn raise rule for the measured Jack-three hand', () => {
    const hand = fixedSyntheticNanoBatch().find((item) => item.sourceHandNumber === '2611200010');
    if (hand === undefined) throw new Error('the fixed Jack-three demo hand is missing');
    const facts = buildHandFacts(hand.record, { kind: 'imported', iterations: 2_000 });
    const turn = facts.decisions.find((decision) => decision.street === 'turn' && decision.plan === 'fold');
    if (turn === undefined) throw new Error('the Jack-three hand has no turn decision');
    expect(turn).toMatchObject({
      holding: 'top pair',
      played: 'call',
      plan: 'fold',
      winChancePct: 53,
      callPricePct: 29,
      oddsBasis: { kind: 'bet', raise: true },
      decidedBy: 'holding',
    });
    expect(oddsCaveat(turn)).toBe('Against a raise, the lab folds top pair when more betting can follow.');
    expect(lessonFor(turn)).toBe('With top pair on the turn, fold to a raise if more betting can follow.');
    expect(turn.rule).toContain('Against a raise, fold unless calling ends betting');
  });

  it('states the price limit when a weak-pair rule folds despite higher showdown odds', () => {
    const table = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 300 });
    const flop = table.decisions[1];
    if (flop === undefined) throw new Error('no flop decision');
    const river = {
      ...flop,
      street: 'river' as const,
      winChancePct: 45,
      callPricePct: 27,
      priceLimitPct: 20,
      oddsAgreeWithPlan: false,
    };
    expect(oddsCaveat(river)).toBe('The lab calls with a weak pair only at call prices up to 20%; here the price is 27%.');
  });
});

describe('the study plan is built from the session\'s real mistakes', () => {
  const records = [sampleTableHand(), aces];
  const aggregate = buildSessionAggregate(analyze(records), records);

  it('counts each mistake once per decision and its hands once each', () => {
    // Equal counts: the mistake in the hand that lost chips comes first.
    expect(aggregate.mistakes.map((mistake) => [mistake.id, mistake.count, mistake.hands])).toEqual([
      ['callWeakPair', 1, 1],
      ['missedReraise', 1, 1],
    ]);
  });

  it('writes the summary and one step per mistake, with its drill, topic, real count and Practice score', () => {
    const plan = offlineStudyPlan(aggregate);
    expect(plan.summary).toBe(
      `Across 2 hands, ${String(aggregate.matchedPct)}% of your decisions matched the plan. Your most frequent mistakes were calling large bets with a weak pair and just calling with top hands instead of re-raising, 1 time each.`,
    );
    expect(plan.steps).toEqual([
      'After Flop drill, topic "Weak pair": calling large bets with a weak pair happened 1 time. With a weak pair, call only if the bet is at most one third of the pot before the bet. You have not practised it yet.',
      'Before Flop drill, topic "Facing Raise · Late": just calling with top hands instead of re-raising happened 1 time. Against a raise, re-raise with a pair of aces, kings or queens or with ace-king instead of just calling. You have not practised it yet.',
      'Compare your draw odds with the call price before you call with a draw. Drill: Call Price.',
    ]);
    expect(checkSteps(plan.steps, ['Before Flop', 'After Flop', 'Call Price'])).toEqual([]);
  });

  it('never writes a result with a minus sign a beginner could misread as a double negative', () => {
    const text = aggregateLines(aggregate).join('\n');
    expect(text).not.toMatch(/-\d/u);
    expect(text).toMatch(/you (won|lost) \d+ chips?|you broke even/u);
  });
});
