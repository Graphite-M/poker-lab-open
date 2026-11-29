import { AIError, AIErrorCode } from 'firebase/ai';
import { describe, expect, it } from 'vitest';
import { analyze } from '../analysis/analyze';
import { explainHand, reviewSession, sourceLabel, type CoachEnvironment, type ModelCall, type ModelPort, type ModelReply } from './coach';
import { buildHandFacts } from './facts';
import { defaultFollowUpQuestion, firstActionQuestion, followUpQuestion, learningQuestionChoices, riverPriceGenerationBounds } from './learning';
import { fixedSyntheticNanoBatch } from './nanoBatch';
import { DEFAULT_COACH_POLICY } from './policy';
import { SAMPLE_OPPONENT_NAMES, sampleTableHand } from './sampleHand';
import { aggregateLines, buildSessionAggregate, offlineStudyPlan, reviewDocument } from './sessionReview';
import { offlineCoachText } from './wording';

const record = sampleTableHand();
const facts = buildHandFacts(record, { kind: 'table', iterations: 400 });
const importedFacts = buildHandFacts({ ...record, source: 'import' }, { kind: 'imported', iterations: 400 });
const followUpId = defaultFollowUpQuestion(facts)?.id ?? '';

/** A model port that records its calls and answers with a fixed reply. */
function fakePort(reply: ModelReply | Error): { port: ModelPort; calls: ModelCall[] } {
  const calls: ModelCall[] = [];
  const port: ModelPort = (call) => {
    calls.push(call);
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  };
  return { port, calls };
}

const env = (port: ModelPort | null): CoachEnvironment => ({ port, policy: DEFAULT_COACH_POLICY, online: () => true });

const goodReply = (source: ModelReply['source']): ModelReply => ({
  source,
  text: JSON.stringify({ questionId: followUpId }),
});

describe('explainHand', () => {
  it('shows an on-device answer that passes the verifier with its real source', async () => {
    const { port, calls } = fakePort(goodReply('on_device'));
    const answer = await explainHand(facts, env(port));
    expect(answer.source).toBe('on_device');
    expect(sourceLabel(answer)).toBe('Gemini Nano · kept on this device');
    expect(answer.fallbackReason).toBeNull();
    expect(answer.content.questionId).toBe(followUpId);
    expect(answer.content.headline).toBe(offlineCoachText(facts).headline);
    expect(calls[0]?.mode).toBe('only_on_device');
  });

  it('names the cloud model when the SDK reports a cloud answer', async () => {
    const { port } = fakePort(goodReply('in_cloud'));
    const answer = await explainHand(facts, env(port), { consented: true });
    expect(sourceLabel(answer)).toBe('Focus details sent to gemini-3.5-flash-lite');
  });

  it('replaces an answer with a wrong number by the offline coach', async () => {
    const { port } = fakePort({
      source: 'on_device',
      text: JSON.stringify({ questionId: 'decision-99-action' }),
    });
    const answer = await explainHand(facts, env(port));
    expect(answer.source).toBe('offline');
    expect(sourceLabel(answer)).toBe('Rule-book coach · no AI');
    expect(answer.content).toEqual(offlineCoachText(facts));
    expect(answer.fallbackReason).toContain('one of the listed hand questions');
    expect(answer.verification?.passed).toBe(false);
  });

  it('names Gemini Nano as the one whose answer was rejected', async () => {
    const { port } = fakePort({ source: 'on_device', text: JSON.stringify({ questionId: 'decision-99-action' }) });
    const answer = await explainHand(facts, env(port));
    expect(answer.fallbackReason?.startsWith("Gemini Nano's answer was rejected: ")).toBe(true);
  });

  it('names the cloud model as the one whose answer was rejected', async () => {
    const { port } = fakePort({ source: 'in_cloud', text: JSON.stringify({ questionId: 'decision-99-action' }) });
    const answer = await explainHand(facts, env(port));
    expect(answer.fallbackReason?.startsWith("gemini-3.5-flash-lite's answer was rejected: ")).toBe(true);
  });

  it('names the model when its reply is not usable at all', async () => {
    const { port } = fakePort({ source: 'on_device', text: 'Here is my answer' });
    const answer = await explainHand(facts, env(port));
    expect(answer.fallbackReason).toBe("Gemini Nano's answer was rejected: the AI reply was unusable (reply is not JSON).");
  });

  it('describes a generic cloud 403 as a denial, not as App Check, and offers one explicit retry', async () => {
    const { port, calls } = fakePort(
      new AIError(
        AIErrorCode.FETCH_ERROR,
        'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: [403 ] Permission denied on the service. [{"@type":"type.googleapis.com/google.rpc.ErrorInfo"}]',
        { status: 403, statusText: '', errorDetails: [] },
      ),
    );
    const answer = await explainHand(facts, { ...env(port), deviceModel: () => 'unavailable' }, { consented: true });
    expect(answer.source).toBe('offline');
    expect(calls).toHaveLength(1);
    expect(answer.fallbackReason).toBe('The cloud service denied this request. No automatic retry was sent. The rule-book coach explained this hand.');
    expect(answer.fallbackReason).not.toMatch(/https?:|\[|AI\/|googleapis/u);
    expect(answer.cloudRetryAvailable).toBe(true);
  });

  it('signals the recorded App attestation refusal and does not ask another cloud model', async () => {
    const appCheck = new AIError(
      AIErrorCode.FETCH_ERROR,
      'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: [403 ] App attestation failed.',
      { status: 403, statusText: '', errorDetails: [] },
    );
    const { port, calls } = fakePort(appCheck);
    const answer = await explainHand(facts, { ...env(port), deviceModel: () => 'unavailable' }, { consented: true });

    expect(answer.fallbackReason).toBe('Firebase App Check rejected this cloud request. No automatic retry was sent. The rule-book coach explained this hand.');
    expect(answer.cloudRetryAvailable).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('keeps an unclassified 401 separate from App Check and stops automatic generation', async () => {
    const unauthorized = new AIError(
      AIErrorCode.FETCH_ERROR,
      'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: [401 ] Invalid API key.',
      { status: 401, statusText: '', errorDetails: [] },
    );
    const { port, calls } = fakePort(unauthorized);
    const answer = await explainHand(facts, { ...env(port), deviceModel: () => 'unavailable' }, { consented: true });

    expect(answer.fallbackReason).toBe('The cloud service did not authorize this request. No automatic retry was sent. The rule-book coach explained this hand.');
    expect(answer.fallbackReason).not.toContain('App Check');
    expect(calls).toHaveLength(1);
    expect(answer.cloudRetryAvailable).toBe(true);
  });

  it('answers offline when the model does not answer in time, even if it ignores the abort', async () => {
    const slow: ModelPort = () => new Promise<ModelReply>(() => undefined);
    const answer = await explainHand(facts, { ...env(slow), deviceModel: () => 'unavailable', timeouts: { hand: 1_100, review: 1_100 } }, { consented: true });
    expect(answer.source).toBe('offline');
    expect(answer.fallbackReason).toBe('gemini-3.5-flash-lite did not answer within 1.1 s. The rule-book coach explained this hand.');
  });

  it('answers offline without calling anything when AI Logic is not set up', async () => {
    const answer = await explainHand(facts, env(null));
    expect(answer.source).toBe('offline');
    expect(answer.fallbackReason).toBe('Firebase AI Logic is not set up in this build.');
  });

  it('stops when the hand is left before the answer arrives', async () => {
    const controller = new AbortController();
    const port: ModelPort = () => {
      controller.abort();
      return Promise.resolve(goodReply('on_device'));
    };
    await expect(explainHand(facts, env(port), {}, controller.signal)).rejects.toThrow();
  });

  it('explains in plain words when an imported hand finds no Gemini Nano and has no cloud consent', async () => {
    const { port, calls } = fakePort(new AIError(AIErrorCode.API_NOT_ENABLED, 'Local LanguageModel API not available in this environment.'));
    const answer = await explainHand(importedFacts, env(port));
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('deviceMissing');
    expect(answer.fallbackReason).toBe(
      'This browser has no usable Gemini Nano. Imported hands stay on your device, so the rule-book coach explained this one.',
    );
  });

  it('does not call anything for an imported hand when Chrome reports no ready Gemini Nano', async () => {
    const { port, calls } = fakePort(goodReply('on_device'));
    const answer = await explainHand(importedFacts, { ...env(port), deviceModel: () => 'downloadable' });
    expect(calls).toHaveLength(0);
    expect(answer.source).toBe('offline');
    expect(answer.content).toEqual(offlineCoachText(importedFacts));
    expect(answer.fallbackReason).toBe(
      'Gemini Nano is not downloaded in this Chrome yet, and imported hands stay on your device. The rule-book coach explained this one.',
    );
  });

  it('sends only the focused hand context to the cloud after the tap', async () => {
    const { port, calls } = fakePort(goodReply('in_cloud'));
    const missing = { ...env(port), deviceModel: () => 'unavailable' as const };
    await explainHand(importedFacts, missing);
    expect(calls).toHaveLength(0);

    const answer = await explainHand(importedFacts, missing, { consented: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.mode).toBe('only_in_cloud');
    expect(sourceLabel(answer)).toBe('Focus details sent to gemini-3.5-flash-lite');
    const sent = `${calls[0]?.systemInstruction ?? ''}\n${calls[0]?.prompt ?? ''}`;
    expect(sent).toContain('FOCUS CONTEXT');
    expect(sent).toContain('9♥ 9♦');
    expect(sent).not.toContain('Rule:');
    expect(sent).not.toContain('Result:');
    for (const name of [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName', record.id]) expect(sent).not.toContain(name);
    expect(sent).not.toMatch(/PokerStars|Hand #|Seat \d|\d{4}\/\d{2}\/\d{2}/u);
  });

  it('separates the local answer source from an approved cloud request that has no answer', async () => {
    const { port, calls } = fakePort(
      new AIError(
        AIErrorCode.FETCH_ERROR,
        'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: [403 ] Permission denied on the service. [{"@type":"type.googleapis.com/google.rpc.ErrorInfo"}]',
        { status: 403, statusText: '', errorDetails: [] },
      ),
    );
    const answer = await explainHand(importedFacts, { ...env(port), deviceModel: () => 'unavailable' }, { consented: true });
    expect(calls.map((call) => call.mode)).toEqual(['only_in_cloud']);
    expect(answer.source).toBe('offline');
    expect(sourceLabel(answer)).toBe('Rule-book coach · no AI');
    expect(answer.fallbackReason).toBe(
      'The cloud service denied this request. No automatic retry was sent. The rule-book coach explained this one; no cloud answer was available.',
    );
    expect(answer.cloudRetryAvailable).toBe(true);
    expect(answer.fallbackReason).not.toContain('stay on your device');
  });

  it('keeps imported hands on the device', async () => {
    const { port, calls } = fakePort(goodReply('on_device'));
    await explainHand(importedFacts, env(port));
    expect(calls[0]?.mode).toBe('only_on_device');
  });

  it('never puts a player name or the hand id into the prompt', async () => {
    const { port, calls } = fakePort(goodReply('on_device'));
    await explainHand(importedFacts, env(port));
    const sent = `${calls[0]?.systemInstruction ?? ''}\n${calls[0]?.prompt ?? ''}`;
    expect(sent).toContain('9♥ 9♦');
    for (const name of [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName', record.id]) expect(sent).not.toContain(name);
  });
});

describe('reviewSession', () => {
  const aggregate = buildSessionAggregate(analyze([record]), [record]);

  it('does not call the cloud without consent', async () => {
    const { port, calls } = fakePort(goodReply('in_cloud'));
    const answer = await reviewSession(aggregate, env(port), { consented: false });
    expect(calls).toHaveLength(0);
    expect(answer.source).toBe('offline');
    expect(answer.content).toEqual(offlineStudyPlan(aggregate));
  });

  it('shows a verified cloud study plan after consent', async () => {
    const { port, calls } = fakePort({
      source: 'in_cloud',
      text: JSON.stringify({
        summary: `Across ${String(aggregate.hands)} hands, ${String(aggregate.matchedPct)}% of your decisions matched the plan, and the habit to fix is calling on the flop with a weak pair.`,
        step1: 'Practise After Flop to fold weak pairs to big bets.',
        step2: 'Practise Call Price before calling.',
        step3: 'Practise Turn & River Coach.',
      }),
    });
    const answer = await reviewSession(aggregate, env(port), { consented: true });
    expect(calls[0]?.mode).toBe('only_in_cloud');
    expect(sourceLabel(answer, 'totals')).toBe('Totals sent to gemini-3.5-flash-lite');
  });

  it('retries a refused study-plan request only after the caller asks again', async () => {
    const plan = JSON.stringify({
      summary: `Across ${String(aggregate.hands)} hands, ${String(aggregate.matchedPct)}% of your decisions matched the plan, and the habit to fix is calling on the flop with a weak pair.`,
      step1: 'Practise After Flop to fold weak pairs to big bets.',
      step2: 'Practise Call Price before calling.',
      step3: 'Practise Turn & River Coach.',
    });
    const calls: ModelCall[] = [];
    const steps: (ModelReply | Error)[] = [
      new AIError(AIErrorCode.FETCH_ERROR, 'App attestation failed.', { status: 403, statusText: '', errorDetails: [] }),
      { source: 'in_cloud', text: plan },
    ];
    const port: ModelPort = (call) => {
      calls.push(call);
      const next = steps.shift();
      if (next === undefined) return Promise.reject(new Error('unexpected generation'));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    };
    const environment = { ...env(port), deviceModel: () => 'unavailable' as const };

    const refused = await reviewSession(aggregate, environment, { consented: true });
    expect(calls).toHaveLength(1);
    expect(refused.cloudRetryAvailable).toBe(true);

    const accepted = await reviewSession(aggregate, environment, { consented: true, retryCloud: true });
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.mode)).toEqual(['only_in_cloud', 'only_in_cloud']);
    expect(accepted.source).toBe('in_cloud');
  });

  it('sends and stores totals only', () => {
    const plan = offlineStudyPlan(aggregate);
    const stored = JSON.stringify(reviewDocument(aggregate, plan, 'offline', null));
    const sent = aggregateLines(aggregate).join('\n');
    for (const name of [...SAMPLE_OPPONENT_NAMES, 'HeroScreenName', record.id]) {
      expect(sent).not.toContain(name);
      expect(stored).not.toContain(name);
    }
    expect(sent).not.toMatch(/[♠♥♦♣]/u);
  });
});

describe('the model selects a bounded learning question', () => {
  it('accepts a valid alternate choice while the app writes all visible teaching text', async () => {
    const choices = learningQuestionChoices(facts);
    expect(choices.length).toBeGreaterThan(1);
    const alternateId = choices.at(-1)?.id;
    expect(alternateId).toBeDefined();
    expect(alternateId).not.toBe(defaultFollowUpQuestion(facts)?.id);
    const { port, calls } = fakePort({ source: 'on_device', text: JSON.stringify({ questionId: alternateId }) });
    const answer = await explainHand(facts, env(port));
    expect(answer.source).toBe('on_device');
    expect(answer.content.questionId).toBe(alternateId);
    expect(calls[0]?.format.deviceConstraint.properties?.questionId?.enum).toEqual(choices.map((choice) => choice.id));
    expect(calls[0]?.format.cloudSchema.properties?.questionId?.enum).toEqual(choices.map((choice) => choice.id));
    expect(answer.content.headline).toBe(offlineCoachText(facts).headline);
    expect(answer.content.explanation).toBe(offlineCoachText(facts).explanation);
    expect(answer.content.tip).toBe(offlineCoachText(facts).tip);
    expect(calls[0]?.prompt).toContain('Pick a different question about this same focus decision');
  });

  it.each([
    { label: 'Jack-four', firstId: 'decision-7-action' },
    { label: 'Jack-three', firstId: 'decision-6-action' },
  ])('constrains the $label reply away from its answered first question', async ({ label, firstId }) => {
    const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === label)?.record;
    if (hand === undefined) throw new Error(`The fixed ${label} demo hand is missing`);
    const demoFacts = buildHandFacts(hand, { kind: 'imported', iterations: 2000 });
    const first = firstActionQuestion(demoFacts);
    const bounds = riverPriceGenerationBounds(demoFacts);
    const allowedIds = bounds === null ? learningQuestionChoices(demoFacts).map((choice) => choice.id) : [bounds.questionId];
    expect(first?.id).toBe(firstId);
    expect(allowedIds).not.toContain(firstId);

    const { port, calls } = fakePort({ source: 'on_device', text: JSON.stringify({ questionId: firstId }) });
    const answer = await explainHand(demoFacts, env(port));
    expect(calls[0]?.format.deviceConstraint.properties?.questionId?.enum).toEqual(allowedIds);
    expect(calls[0]?.format.cloudSchema.properties?.questionId?.enum).toEqual(allowedIds);
    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('rejected');
    expect(answer.verification?.passed).toBe(false);
  });

  it.each(['King-eight', 'Queen-four', 'Jack-three'])('uses a legal generated river price for the %s synthetic hand', async (label) => {
    const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === label)?.record;
    if (hand === undefined) throw new Error(`The fixed ${label} demo hand is missing`);
    const demoFacts = buildHandFacts(hand, { kind: 'imported', iterations: 2000 });
    const bounds = riverPriceGenerationBounds(demoFacts);
    expect(bounds).not.toBeNull();
    const decision = demoFacts.decisions.find((item) => bounds !== null && bounds.questionId === `decision-${String(item.step)}-riverPrice`);
    const exercise = decision?.riverPriceExercise;
    if (bounds === null || exercise == null) throw new Error(`The ${label} river-price exercise is missing`);
    const generatedBet = [...exercise.callRanges, ...exercise.foldRanges]
      .flatMap((range) => Array.from({ length: Math.floor((range.maxChips - range.minChips) / range.stepChips) + 1 }, (_, index) => range.minChips + index * range.stepChips))
      .find((chips) => chips !== exercise.recordedBetChips && chips !== exercise.defaultBetChips);
    if (generatedBet === undefined) throw new Error(`The ${label} scenario has no distinct safe price`);
    const { port, calls } = fakePort({
      source: 'on_device',
      text: JSON.stringify({ questionId: bounds.questionId, betChips: generatedBet }),
    });

    const answer = await explainHand(demoFacts, env(port));

    expect(answer.source).toBe('on_device');
    expect(answer.verification).toEqual({ passed: true, problems: [] });
    expect(answer.content.betChips).toBe(generatedBet);
    expect(calls[0]?.mode).toBe('only_on_device');
    expect(calls[0]?.format.exactFields).toBe(true);
    expect(calls[0]?.format.cloudSchema.additionalProperties).toBeUndefined();
    expect(calls[0]?.format.deviceConstraint.additionalProperties).toBe(false);
    expect(calls[0]?.format.deviceConstraint.properties?.betChips?.type).toBe('number');
    expect(calls[0]?.format.deviceConstraint.properties?.questionId?.enum).toEqual([bounds.questionId]);
    const safeAlternatives = bounds.betRanges.map((range) => range.minChips === range.maxChips ? String(range.minChips) : `${String(range.minChips)}–${String(range.maxChips)}`).join(', ');
    expect(calls[0]?.prompt).toContain(`from these legal alternatives (chips): ${safeAlternatives}`);
    expect(safeAlternatives).not.toContain(String(exercise.recordedBetChips));
    expect(safeAlternatives).not.toContain(String(exercise.breakEvenCallChips));
    expect(calls[0]?.prompt).not.toContain(String(exercise.breakEvenCallChips));
    expect(followUpQuestion(demoFacts, answer.content.questionId, answer.content.betChips)?.riverPriceResult).toMatchObject({
      requestedBetChips: generatedBet,
      acceptedBetChips: generatedBet,
      priceSource: 'requested',
    });
  });

  it('rejects extra generated advice fields and shows only the rule-book coach', async () => {
    const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === 'King-eight')?.record;
    if (hand === undefined) throw new Error('The fixed King-eight demo hand is missing');
    const demoFacts = buildHandFacts(hand, { kind: 'imported', iterations: 2000 });
    const bounds = riverPriceGenerationBounds(demoFacts);
    if (bounds === null) throw new Error('The King-eight river-price exercise is missing');
    const decision = demoFacts.decisions.find((item) => bounds.questionId === `decision-${String(item.step)}-riverPrice`);
    const exercise = decision?.riverPriceExercise;
    if (exercise == null) throw new Error('The King-eight river-price facts are missing');
    const generatedBet = [...exercise.callRanges, ...exercise.foldRanges]
      .flatMap((range) => Array.from({ length: Math.floor((range.maxChips - range.minChips) / range.stepChips) + 1 }, (_, index) => range.minChips + index * range.stepChips))
      .find((chips) => chips !== exercise.recordedBetChips && chips !== exercise.defaultBetChips);
    if (generatedBet === undefined) throw new Error('The King-eight scenario has no distinct safe price');
    const { port, calls } = fakePort({
      source: 'on_device',
      text: JSON.stringify({ questionId: bounds.questionId, betChips: generatedBet, answer: 'fold' }),
    });

    const answer = await explainHand(demoFacts, env(port));

    expect(calls).toHaveLength(1);
    expect(answer.source).toBe('offline');
    expect(sourceLabel(answer)).toBe('Rule-book coach · no AI');
    expect(answer.offlineCause).toBe('rejected');
    expect(answer.content.questionId).toBeNull();
    expect(answer.verification).toMatchObject({ passed: false, problems: [{ kind: 'shape', found: 'unexpected field answer' }] });
    expect(answer.fallbackReason).toContain('answer was rejected: the AI reply was unusable (unexpected field answer)');
    expect(answer.fallbackReason).not.toContain('river-price exercise');
  });

  it('rejects an unsafe generated price and reports no verified generated lesson', async () => {
    const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === 'King-eight')?.record;
    if (hand === undefined) throw new Error('The fixed King-eight demo hand is missing');
    const demoFacts = buildHandFacts(hand, { kind: 'imported', iterations: 2000 });
    const bounds = riverPriceGenerationBounds(demoFacts);
    if (bounds === null) throw new Error('The King-eight river-price exercise is missing');
    const { port } = fakePort({
      source: 'on_device',
      text: JSON.stringify({ questionId: bounds.questionId, betChips: bounds.minBetChips - 1 }),
    });

    const answer = await explainHand(demoFacts, env(port));

    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('rejected');
    expect(answer.verification).toMatchObject({ passed: false, problems: [{ kind: 'betPrice' }] });
    expect(answer.fallbackReason).toContain('the proposed bet could not be verified');
    expect(answer.content.questionId).toBeNull();
  });

  it('answers locally without a model call when a hand has no follow-up menu', async () => {
    const noMenuFacts = { ...importedFacts, decisions: [], mistakes: 0 };
    const { port, calls } = fakePort({ source: 'on_device', text: JSON.stringify({ questionId: 'decision-1-action' }) });
    const answer = await explainHand(noMenuFacts, env(port), { asked: true });
    expect(calls).toHaveLength(0);
    expect(answer.source).toBe('offline');
    expect(answer.content).toEqual(offlineCoachText(noMenuFacts));
    expect(answer.content.questionId).toBeNull();
    expect(answer.fallbackReason).toBeNull();
    expect(answer.offlineCause).toBeNull();
  });

  it('does not let legacy free prose reverse the plan', async () => {
    const { port } = fakePort({
      source: 'on_device',
      text: JSON.stringify({ take: 'You called with nothing on the turn. Folding was not the right lesson.' }),
    });
    const answer = await explainHand(facts, env(port));
    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('rejected');
    expect(answer.content.tip).toBe(offlineCoachText(facts).tip);
  });
});
