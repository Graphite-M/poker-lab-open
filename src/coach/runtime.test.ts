import { afterEach, describe, expect, it, vi } from 'vitest';
import { analyze } from '../analysis/analyze';
import { explainHand, reviewSession, sourceLabel } from './coach';
import { buildHandFacts } from './facts';
import { AI_NOT_LOADED_REASON, CoachRuntime, type RuntimeLoaders } from './runtime';
import { sampleTableHand } from './sampleHand';
import { buildSessionAggregate, offlineStudyPlan } from './sessionReview';
import { offlineCoachText } from './wording';
import { HAND_REPLY } from './prompts';

const record = sampleTableHand();
const facts = buildHandFacts(record, { kind: 'table', iterations: 200 });

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'LanguageModel');
  vi.restoreAllMocks();
});

/** Loaders whose Firebase chunk fails like a stale or offline tab does. */
function brokenChunk(): { loaders: RuntimeLoaders; attempts: () => number } {
  let attempts = 0;
  const fail = (): Promise<never> => {
    attempts += 1;
    return Promise.reject(new TypeError('Failed to fetch dynamically imported module: https://example.test/assets/firebase-abc.js'));
  };
  return { loaders: { firebase: fail, firestore: fail }, attempts: () => attempts };
}

describe('when the Firebase chunk does not load', () => {
  it('gives an environment with no model and a plain reason, instead of rejecting', async () => {
    const runtime = new CoachRuntime(brokenChunk().loaders);
    const env = await runtime.environment();
    expect(env.port).toBeNull();
    expect(env.portProblem).toBe(AI_NOT_LOADED_REASON);
    expect(runtime.getView().firebase).toBe('failed');
    expect(runtime.getView().deviceModel).toBe('unsupported');
  });

  it('lets the rule-book coach explain the hand and say why', async () => {
    const env = await new CoachRuntime(brokenChunk().loaders).environment();
    const answer = await explainHand(facts, env);
    expect(sourceLabel(answer)).toBe('Rule-book coach · no AI');
    expect(answer.content).toEqual(offlineCoachText(facts));
    expect(answer.fallbackReason).toBe(`${AI_NOT_LOADED_REASON} The rule-book coach explained this hand.`);
  });

  it('still writes a study plan when "Get a study plan" is clicked', async () => {
    const aggregate = buildSessionAggregate(analyze([record]), [record]);
    const env = await new CoachRuntime(brokenChunk().loaders).environment();
    const answer = await reviewSession(aggregate, env, { consented: true });
    expect(answer.source).toBe('offline');
    expect(answer.content).toEqual(offlineStudyPlan(aggregate));
    expect(answer.fallbackReason).toBe(`${AI_NOT_LOADED_REASON} The rule-book coach wrote this plan.`);
  });

  it('tries the import again on the next request, so a reconnect brings the AI back', async () => {
    const broken = brokenChunk();
    const runtime = new CoachRuntime(broken.loaders);
    await runtime.environment();
    const first = broken.attempts();
    await runtime.environment();
    expect(broken.attempts()).toBeGreaterThan(first);
  });

  it('reads no saved plans and saves none, without throwing', async () => {
    const runtime = new CoachRuntime(brokenChunk().loaders);
    expect(await runtime.loadReviews(3)).toEqual([]);
    const saved = await runtime.saveReview({ summary: 's', steps: [], source: 'offline', model: null, hands: 1, matchedPct: 50, mistakes: [] });
    expect(saved.saved).toBe(false);
  });
});

describe('local Nano without Firebase configuration', () => {
  it('exposes a strict device-only model port when Chrome supports the Prompt API', async () => {
    let created = 0;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'available',
      create: async () => {
        created += 1;
        return { prompt: async () => '{"questionId":"q1"}', destroy: () => undefined };
      },
    });
    const firebase = {
      startFirebase: async () => ({ status: 'notConfigured' as const }),
    } as unknown as Awaited<ReturnType<RuntimeLoaders['firebase']>>;
    const loaders: RuntimeLoaders = {
      firebase: async () => firebase,
      firestore: async () => { throw new Error('Firestore is not used in local mode'); },
    };

    const runtime = new CoachRuntime(loaders);
    const environment = await runtime.environment();
    expect(runtime.getView().firebase).toBe('notConfigured');
    expect(environment.cloudReady).toBe(false);
    expect(environment.localDeviceApi).toBe(true);
    expect(environment.policy.tableHandMode).toBe('only_on_device');
    expect(environment.port).not.toBeNull();

    const reply = await environment.port?.({
      mode: 'only_on_device',
      cloudModel: 'gemini-3.5-flash-lite',
      systemInstruction: 'Stay local.',
      prompt: 'Return JSON.',
      format: HAND_REPLY,
    });
    expect(reply).toEqual({ text: '{"questionId":"q1"}', source: 'on_device' });
    expect(created).toBe(1);
  });

  it('warms Gemini Nano through Chrome locally without loading Firebase or making a network request', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch');
    const prompts: string[] = [];
    let firebaseLoads = 0;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'available',
      create: async () => ({
        prompt: async (input: string) => {
          prompts.push(input);
          return 'true';
        },
        destroy: () => undefined,
      }),
    });
    const runtime = new CoachRuntime({
      firebase: async () => {
        firebaseLoads += 1;
        throw new Error('Firebase must not load during the local Nano warm-up');
      },
      firestore: async () => { throw new Error('Firestore is not used during warm-up'); },
    });

    await runtime.warmDeviceModel();

    expect(firebaseLoads).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(prompts).toEqual(['Answer true.']);
    expect(runtime.getView().warmup.status).toBe('warm');
  });
});
