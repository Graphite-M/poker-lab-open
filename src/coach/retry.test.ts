import { AIError, AIErrorCode } from 'firebase/ai';
import { describe, expect, it } from 'vitest';
import {
  answerDeadlines,
  DEFAULT_TIMEOUTS,
  explainHand,
  reviewSession,
  sourceLabel,
  type CoachEnvironment,
  type CoachTimeouts,
  type DeviceModelState,
  type ModelCall,
  type ModelPort,
  type ModelReply,
} from './coach';
import { analyze } from '../analysis/analyze';
import { buildHandFacts } from './facts';
import { CloudRest, DeviceRest, foldRepeatedNotes } from './failures';
import { DEFAULT_COACH_POLICY } from './policy';
import { DEVICE_HAND_SYSTEM_INSTRUCTION, HAND_SYSTEM_INSTRUCTION, deviceHandPrompt, handPrompt } from './prompts';
import { deviceLearningChoiceLines, firstActionQuestion, learningChoiceLines, defaultFollowUpQuestion, questionSelectionContext } from './learning';
import { busyRetryDelayMs, minimumRetrySliceMs, pickExtraCloudModel } from './retryPolicy';
import { sampleTableHand } from './sampleHand';
import { buildSessionAggregate } from './sessionReview';

const record = sampleTableHand();
const facts = buildHandFacts(record, { kind: 'table', iterations: 400 });
const importedFacts = buildHandFacts({ ...record, source: 'import' }, { kind: 'imported', iterations: 400 });

const fetchError = (status: number, message: string, errorDetails: unknown[] = []): AIError =>
  new AIError(
    AIErrorCode.FETCH_ERROR,
    `Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: [${String(status)} ] ${message}`,
    { status, statusText: '', errorDetails: errorDetails as never[] },
  );

const busy500 = (): AIError => fetchError(500, 'This model is currently experiencing high demand.');
const dailyQuota = (): AIError =>
  fetchError(429, 'You exceeded your current quota, please check your plan and billing details.', [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '41s' },
  ]);

const goodText = JSON.stringify({ questionId: defaultFollowUpQuestion(facts)?.id ?? '' });

type Step = { error: Error } | { reply: ModelReply } | { hang: true };

/** A scripted model port on a fake clock: each call takes `callMs`, each wait moves the clock. */
function scripted(
  steps: Step[],
  options: { device?: DeviceModelState; callMs?: number; cloudRest?: CloudRest; deviceRest?: DeviceRest; hand?: number; timeouts?: Partial<CoachTimeouts>; warm?: boolean } = {},
) {
  let clock = 0;
  const calls: ModelCall[] = [];
  const waits: number[] = [];
  const port: ModelPort = (call) => {
    calls.push(call);
    clock += options.callMs ?? 0;
    const step = steps[calls.length - 1] ?? steps.at(-1);
    if (step === undefined) return Promise.reject(new Error('no step'));
    if ('hang' in step) return new Promise<ModelReply>(() => undefined);
    return 'error' in step ? Promise.reject(step.error) : Promise.resolve(step.reply);
  };
  const env: CoachEnvironment = {
    port,
    policy: DEFAULT_COACH_POLICY,
    online: () => true,
    deviceModel: () => options.device ?? 'unavailable',
    now: () => clock,
    wait: (ms) => {
      waits.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    random: () => 0.5,
    cloudRest: options.cloudRest,
    deviceRest: options.deviceRest,
    timeouts: { hand: options.hand ?? 15_000, review: 30_000, ...options.timeouts },
    deviceWarm: () => options.warm ?? false,
  };
  return { env, calls, waits, clock: () => clock };
}

describe('backoff for a busy cloud model', () => {
  it('waits about 1.5 s, then about 4 s, each spread by up to 20 %, two retries at most', () => {
    expect(busyRetryDelayMs(0, 0, () => 0.5)).toBe(1500);
    expect(busyRetryDelayMs(1, 0, () => 0.5)).toBe(4000);
    expect(busyRetryDelayMs(0, 0, () => 0)).toBe(1200);
    expect(busyRetryDelayMs(1, 0, () => 1)).toBe(4800);
    expect(busyRetryDelayMs(2, 0, () => 0.5)).toBeNull();
    expect(busyRetryDelayMs(0, 2500, () => 0.5)).toBe(2500);
  });

  it('keeps a quarter of the deadline for a retried call and asks gemini-4-hydrogen last', () => {
    expect(minimumRetrySliceMs(15_000)).toBe(3750);
    expect(minimumRetrySliceMs(30_000)).toBe(7500);
    expect(pickExtraCloudModel(new Set(['gemini-3.5-flash-lite']))).toBe('gemini-3.8-flash');
    expect(pickExtraCloudModel(new Set(['gemini-3.5-flash-lite', 'gemini-3.8-flash']))).toBe('gemini-4-hydrogen');
    expect(pickExtraCloudModel(new Set(['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen']))).toBeNull();
  });

  it('folds a reason repeated by retries into one sentence', () => {
    expect(foldRepeatedNotes(['a was busy.', 'a was busy.', 'b was busy.'])).toEqual(['a was busy (2 tries).', 'b was busy.']);
  });
});

describe('deadlines', () => {
  const deadline = (task: 'tableHand' | 'importedHand' | 'sessionReview', deviceFirst: boolean, cloudAfter: boolean, warm: boolean) =>
    answerDeadlines({ task, deviceFirst, cloudAfter, warm });

  it('gives a Play Table hand 25 s: Gemini Nano 12 s on a loaded model, 20 s on the first call, the cloud the rest', () => {
    expect(deadline('tableHand', true, true, true)).toEqual({ totalMs: 25_000, deviceMs: 12_000 });
    expect(deadline('tableHand', true, true, false)).toEqual({ totalMs: 25_000, deviceMs: 20_000 });
  });

  it('gives Gemini Nano all 25 s of an imported hand, and keeps 15 s for a hand the cloud answers alone', () => {
    expect(deadline('importedHand', true, false, false)).toEqual({ totalMs: 25_000, deviceMs: 25_000 });
    expect(deadline('tableHand', false, true, false)).toEqual({ totalMs: 15_000, deviceMs: 0 });
    expect(deadline('importedHand', false, true, false)).toEqual({ totalMs: 15_000, deviceMs: 0 });
  });

  it('keeps 30 s for the study plan, with the same Gemini Nano limits if a template routes it there', () => {
    expect(deadline('sessionReview', false, true, false)).toEqual({ totalMs: 30_000, deviceMs: 0 });
    expect(deadline('sessionReview', true, true, true)).toEqual({ totalMs: 30_000, deviceMs: 12_000 });
  });

  it('never lets a hand run past 25 s', () => {
    expect(Math.max(DEFAULT_TIMEOUTS.hand, DEFAULT_TIMEOUTS.handWithNano)).toBe(25_000);
    expect(DEFAULT_TIMEOUTS.nanoCold).toBeLessThan(DEFAULT_TIMEOUTS.handWithNano);
  });
});

describe("Gemini Nano's compact focus menu", () => {
  const firstQuestionId = firstActionQuestion(facts)?.id ?? '';
  const selectionLines = questionSelectionContext(facts);
  const deviceChoices = deviceLearningChoiceLines(facts);
  const cloudChoices = learningChoiceLines(facts);

  it('uses the same focused context and allowed question IDs on-device and in the cloud', async () => {
    const device = scripted([{ reply: { source: 'on_device', text: goodText } }], {
      device: 'available',
    });
    const cloud = scripted([{ reply: { source: 'in_cloud', text: goodText } }], {
      device: 'available',
    });
    await explainHand(facts, device.env);
    await explainHand(facts, cloud.env, { consented: true });
    expect(device.calls[0]?.mode).toBe('only_on_device');
    expect(device.calls[0]?.systemInstruction).toBe(DEVICE_HAND_SYSTEM_INSTRUCTION);
    expect(device.calls[0]?.prompt).toBe(deviceHandPrompt(selectionLines, firstQuestionId, deviceChoices));
    expect(cloud.calls[0]?.mode).toBe('only_in_cloud');
    expect(cloud.calls[0]?.systemInstruction).toBe(HAND_SYSTEM_INSTRUCTION);
    expect(cloud.calls[0]?.prompt).toBe(handPrompt(selectionLines, firstQuestionId, cloudChoices));
    expect(device.calls[0]?.prompt).toContain('9♥ 9♦');
    expect(cloud.calls[0]?.prompt).toContain('9♥ 9♦');
  });

  it('checks the same selected ID whichever side answers', async () => {
    const invalid = JSON.stringify({ questionId: 'decision-99-action' });
    const onDevice = scripted([{ reply: { source: 'in_cloud', text: invalid } }], { device: 'available' });
    const shortAnswer = await explainHand(facts, onDevice.env);
    expect(shortAnswer.source).toBe('offline');
    expect(shortAnswer.verification?.problems.map((problem) => problem.kind)).toContain('question');

    const cloudOnly = scripted([{ reply: { source: 'in_cloud', text: invalid } }], { device: 'unavailable' });
    const fullAnswer = await explainHand(facts, cloudOnly.env, { consented: true });
    expect(fullAnswer.source).toBe('offline');
    expect(fullAnswer.verification?.problems.map((problem) => problem.kind)).toContain('question');
  });

  it('labels a cloud answer after the player consents to send the focus', async () => {
    const { env, calls } = scripted([{ reply: { source: 'in_cloud', text: goodText } }], { device: 'available' });
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls[0]?.mode).toBe('only_in_cloud');
    expect(calls[0]?.prompt).toBe(handPrompt(selectionLines, firstQuestionId, cloudChoices));
    expect(sourceLabel(answer)).toBe('Focus details sent to gemini-3.5-flash-lite');
  });
});

describe('the model chain', () => {
  it('asks a busy model again after 1.5 s and 4 s and shows its answer from the third try', async () => {
    const { env, calls, waits } = scripted([{ error: busy500() }, { error: busy500() }, { reply: { source: 'in_cloud', text: goodText } }]);
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls.map((call) => [call.mode, call.cloudModel])).toEqual([
      ['only_in_cloud', 'gemini-3.5-flash-lite'],
      ['only_in_cloud', 'gemini-3.5-flash-lite'],
      ['only_in_cloud', 'gemini-3.5-flash-lite'],
    ]);
    expect(waits).toEqual([1500, 4000]);
    expect(sourceLabel(answer)).toBe('Focus details sent to gemini-3.5-flash-lite');
    expect(answer.routeNote).toBe('gemini-3.5-flash-lite was busy (2 tries). gemini-3.5-flash-lite answered on try 3.');
  });

  it('asks one other free model when the routed one stays busy, and labels the answer with it', async () => {
    const { env, calls } = scripted([
      { error: busy500() },
      { error: busy500() },
      { error: busy500() },
      { reply: { source: 'in_cloud', text: goodText } },
    ]);
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls.map((call) => call.cloudModel)).toEqual([
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash-lite',
      'gemini-3.8-flash',
    ]);
    expect(sourceLabel(answer)).toBe('Focus details sent to gemini-3.8-flash');
    expect(answer.routeNote).toBe('gemini-3.5-flash-lite was busy (3 tries). gemini-3.8-flash answered.');
  });

  it('never runs past the answer deadline: no retry starts without a quarter of it left', async () => {
    const { env, calls, clock } = scripted([{ error: busy500() }], { callMs: 2_000 });
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls).toHaveLength(3);
    expect(clock()).toBeLessThanOrEqual(15_000);
    expect(answer.source).toBe('offline');
    expect(answer.fallbackReason).toBe('gemini-3.5-flash-lite was busy (3 tries). The rule-book coach explained this hand.');
  });

  it('after a used-up daily quota goes straight to one other model and rests the used-up one', async () => {
    const cloudRest = new CloudRest();
    const first = scripted([{ error: dailyQuota() }, { reply: { source: 'in_cloud', text: goodText } }], { cloudRest });
    const answer = await explainHand(facts, first.env, { consented: true });
    expect(first.calls.map((call) => call.cloudModel)).toEqual(['gemini-3.5-flash-lite', 'gemini-3.8-flash']);
    expect(first.waits).toEqual([]);
    expect(answer.routeNote).toBe('gemini-3.5-flash-lite has used its free requests for today. gemini-3.8-flash answered.');

    const second = scripted([{ reply: { source: 'in_cloud', text: goodText } }], { cloudRest });
    await explainHand(facts, second.env, { consented: true });
    expect(second.calls.map((call) => call.cloudModel)).toEqual(['gemini-3.8-flash']);
  });

  it('never retries an App Check refusal', async () => {
    const { env, calls } = scripted([{ error: fetchError(403, 'Firebase App Check token is invalid.') }]);
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls).toHaveLength(1);
    expect(answer.fallbackReason).toBe(
      'Firebase App Check rejected this cloud request. No automatic retry was sent. The rule-book coach explained this hand.',
    );
    expect(answer.cloudRetryAvailable).toBe(true);
  });

  it('never retries a network error, and never shows the SDK text', async () => {
    const offlineError = new AIError(
      AIErrorCode.ERROR,
      'Error fetching from https://firebasevertexai.googleapis.com/v1beta/projects/demo/models/x:generateContent: Failed to fetch',
    );
    const { env, calls } = scripted([{ error: offlineError }]);
    const answer = await explainHand(facts, env, { consented: true });
    expect(calls).toHaveLength(1);
    expect(answer.fallbackReason).toBe('The cloud could not be reached (no connection). The rule-book coach explained this hand.');
  });

  it('keeps a failed Gemini Nano request local until the player consents to send the focus', async () => {
    const { env, calls } = scripted([{ error: new Error('UnknownError: Other generic failures occurred.') }, { reply: { source: 'in_cloud', text: goodText } }], {
      device: 'available',
    });
    const answer = await explainHand(facts, env);
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.offlineCause).toBe('deviceMissing');
    expect(answer.cloudRetryAvailable).toBe(false);
    const shared = await explainHand(facts, env, { consented: true });
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device', 'only_in_cloud']);
    expect(shared.source).toBe('in_cloud');
  });

  it('limits an unconsented Gemini Nano call to the full local-only deadline', async () => {
    const { env, calls } = scripted([{ hang: true }, { reply: { source: 'in_cloud', text: goodText } }], {
      device: 'available',
      timeouts: { handWithNano: 1_200, nanoCold: 1_200, nanoWarm: 600 },
    });
    const answer = await explainHand(facts, env);
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.source).toBe('offline');
    expect(answer.fallbackReason).toBe('Gemini Nano did not answer within 1.2 s. The rule-book coach explained this hand.');
    const shared = await explainHand(facts, env, { consented: true });
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device', 'only_in_cloud']);
    expect(shared.source).toBe('in_cloud');
  });

  it('keeps a warm but unconsented Gemini Nano call inside the local-only deadline', async () => {
    const { env, calls } = scripted([{ hang: true }], {
      device: 'available',
      warm: true,
      timeouts: { handWithNano: 1_200, nanoCold: 1_200, nanoWarm: 600 },
    });
    const answer = await explainHand(facts, env);
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.fallbackReason).toContain('Gemini Nano did not answer within 1.2 s.');
  });

  it('gives Gemini Nano the whole deadline on an imported hand, where no cloud follows', async () => {
    const { env, calls } = scripted([{ hang: true }], { device: 'available', timeouts: { handWithNano: 1_500, nanoCold: 300, nanoWarm: 200 } });
    const answer = await explainHand(importedFacts, env);
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.fallbackReason).toBe(
      'Gemini Nano did not answer within 1.5 s. Imported hands stay on your device, so the rule-book coach explained this one.',
    );
  });

  it('never sends an imported hand to the cloud when Gemini Nano fails on it', async () => {
    const { env, calls } = scripted([{ error: new Error('UnknownError: Other generic failures occurred.') }], { device: 'available' });
    const answer = await explainHand(importedFacts, env);
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device']);
    expect(answer.offlineCause).toBe('deviceMissing');
    expect(answer.fallbackReason).toBe('Gemini Nano could not answer. Imported hands stay on your device, so the rule-book coach explained this one.');
  });

  it('retries the study plan the same way, with its own 30 s deadline', async () => {
    const aggregate = buildSessionAggregate(analyze([record]), [record]);
    const plan = JSON.stringify({
      summary: `Across ${String(aggregate.hands)} hands, ${String(aggregate.matchedPct)}% of your decisions matched the plan, and the habit to fix is calling on the flop with a weak pair.`,
      step1: 'Practise After Flop to fold weak pairs to big bets.',
      step2: 'Practise Call Price before calling.',
      step3: 'Practise Turn & River Coach.',
    });
    const { env, calls, waits } = scripted([{ error: busy500() }, { reply: { source: 'in_cloud', text: plan } }]);
    const answer = await reviewSession(aggregate, env, { consented: true });
    expect(calls.map((call) => call.mode)).toEqual(['only_in_cloud', 'only_in_cloud']);
    expect(waits).toEqual([1500]);
    expect(answer.source).toBe('in_cloud');
  });
});

describe('Gemini Nano is remembered for the visit after a timeout or an "unavailable"', () => {
  const nanoLimits = { handWithNano: 1_000, nanoCold: 100, nanoWarm: 100 };
  const cloudAnswer: Step = { reply: { source: 'in_cloud', text: goodText } };
  const modes = (calls: readonly ModelCall[]): string[] => calls.map((call) => call.mode);

  it('does not send later hands to the cloud after a Nano timeout until the player consents', async () => {
    const deviceRest = new DeviceRest();
    const { env, calls } = scripted([{ hang: true }, cloudAnswer], { device: 'available', deviceRest, timeouts: nanoLimits });
    const first = await explainHand(facts, env);
    expect(first.fallbackReason).toContain('Gemini Nano did not answer within 1 s.');
    const second = await explainHand(facts, env);
    expect(modes(calls)).toEqual(['only_on_device']);
    expect(second.offlineCause).toBe('deviceMissing');
    expect(second.fallbackReason).toContain('It is not asked again this visit');
    const shared = await explainHand(facts, env, { consented: true });
    expect(modes(calls)).toEqual(['only_on_device', 'only_in_cloud']);
    expect(calls[1]?.systemInstruction).toBe(HAND_SYSTEM_INSTRUCTION);
    expect(shared.source).toBe('in_cloud');
  });

  it('also remembers a Chrome that has no usable Gemini Nano', async () => {
    const deviceRest = new DeviceRest();
    const { env, calls } = scripted([{ error: new AIError(AIErrorCode.API_NOT_ENABLED, 'Local LanguageModel API not available.') }, cloudAnswer], {
      device: 'available',
      deviceRest,
    });
    await explainHand(facts, env);
    expect(deviceRest.reason()).toBe('This browser has no usable Gemini Nano.');
    const second = await explainHand(facts, env);
    expect(second.offlineCause).toBe('deviceMissing');
    expect(modes(calls)).toEqual(['only_on_device']);
    const shared = await explainHand(facts, env, { consented: true });
    expect(shared.source).toBe('in_cloud');
    expect(modes(calls)).toEqual(['only_on_device', 'only_in_cloud']);
  });

  it('does not remember an answer that failed for another reason: Gemini Nano is asked again', async () => {
    const deviceRest = new DeviceRest();
    const { env, calls } = scripted([
      { error: new Error('UnknownError: Other generic failures occurred.') },
      { error: new Error('UnknownError: Other generic failures occurred.') },
    ], { device: 'available', deviceRest });
    await explainHand(facts, env);
    await explainHand(facts, env);
    expect(deviceRest.reason()).toBeNull();
    expect(modes(calls)).toEqual(['only_on_device', 'only_on_device']);
  });

  it('does not remember a hand the player left, or an answer the checker rejected', async () => {
    const left = new DeviceRest();
    const own = new AbortController();
    const hanging = scripted([{ hang: true }], { device: 'available', deviceRest: left, timeouts: { handWithNano: 3_000, nanoCold: 80, nanoWarm: 80 } });
    const leaving = explainHand(facts, hanging.env, {}, own.signal);
    setTimeout(() => {
      own.abort(new Error('left the hand'));
    }, 10);
    await expect(leaving).rejects.toThrow();
    expect(left.reason()).toBeNull();

    const rejected = new DeviceRest();
    const wrong = JSON.stringify({ questionId: 'decision-99-action' });
    const { env } = scripted([{ reply: { source: 'on_device', text: wrong } }], { device: 'available', deviceRest: rejected });
    const answer = await explainHand(facts, env);
    expect(answer.offlineCause).toBe('rejected');
    expect(rejected.reason()).toBeNull();
  });

  it('keeps an imported hand on the device and offers to send it, without asking Gemini Nano again', async () => {
    const deviceRest = new DeviceRest();
    deviceRest.rest('Gemini Nano did not answer within 20 s.');
    const { env, calls } = scripted([cloudAnswer], { device: 'available', deviceRest });
    const answer = await explainHand(importedFacts, env);
    expect(calls).toHaveLength(0);
    expect(answer.source).toBe('offline');
    expect(answer.offlineCause).toBe('deviceMissing');
    expect(answer.fallbackReason).toBe(
      'Gemini Nano did not answer within 20 s. It is not asked again this visit, and imported hands stay on your device. The rule-book coach explained this one.',
    );
  });

  it('goes to the rule-book coach without a network, and to the cloud after the player taps for an imported hand', async () => {
    const deviceRest = new DeviceRest();
    deviceRest.rest('Gemini Nano did not answer within 12 s.');
    const { env, calls } = scripted([cloudAnswer], { device: 'available', deviceRest });
    const offline = await explainHand(facts, { ...env, online: () => false });
    expect(calls).toHaveLength(0);
    expect(offline.fallbackReason).toBe('Gemini Nano did not answer within 12 s. It is not asked again this visit, and there is no network. The rule-book coach explained this one.');
    const sent = await explainHand(importedFacts, env, { consented: true });
    expect(modes(calls)).toEqual(['only_in_cloud']);
    expect(sent.source).toBe('in_cloud');
  });

  it('tells an online local player when cloud coaching is not configured', async () => {
    const { env, calls } = scripted([cloudAnswer], { device: 'unavailable' });
    const answer = await explainHand(facts, { ...env, cloudReady: false, localDeviceApi: true });
    expect(calls).toHaveLength(0);
    expect(answer.source).toBe('offline');
    expect(answer.fallbackReason).toContain('Cloud coaching is not configured in this copy.');
    expect(answer.fallbackReason).not.toContain('no network');
  });

  it('keeps the first reason and forgets it when cleared', () => {
    const rest = new DeviceRest();
    rest.rest('first');
    rest.rest('second');
    expect(rest.reason()).toBe('first');
    rest.clear();
    expect(rest.reason()).toBeNull();
  });
});
