import { getAI, GoogleAIBackend, InferenceMode } from 'firebase/ai';
import { initializeApp } from 'firebase/app';
import { afterEach, describe, expect, it } from 'vitest';
import { hybridParams, warmDeviceModel, warmupParams, WARMUP_PROMPT } from './firebase';
import { recentCoachLog } from './log';
import { DEVICE_HAND_SYSTEM_INSTRUCTION, HAND_REPLY } from './prompts';
import { CoachRuntime } from './runtime';
import { DeviceWarmup, WARMUP_FAILED, type WarmAttempt, type WarmupView } from './warmup';

/** A warm-up whose tries are scripted, with the views it reported and the gesture it waits for. */
function scripted(tries: (() => Promise<WarmAttempt>)[]) {
  const views: WarmupView[] = [];
  let calls = 0;
  let gesture: (() => void) | null = null;
  const warmup = new DeviceWarmup({
    warm: () => {
      const next = tries[calls] ?? tries.at(-1);
      calls += 1;
      if (next === undefined) return Promise.reject(new Error('no try scripted'));
      return next();
    },
    nextGesture: (retry) => {
      gesture = retry;
    },
    onChange: (view) => {
      views.push(view);
    },
  });
  return {
    warmup,
    views,
    calls: () => calls,
    tap: (): void => {
      const retry = gesture;
      gesture = null;
      retry?.();
    },
    waitingForTap: () => gesture !== null,
  };
}

const primed = (ms: number): (() => Promise<WarmAttempt>) => () => Promise.resolve({ status: 'warm', ms, keeper: {} });
const notReady = (): Promise<WarmAttempt> => Promise.resolve({ status: 'notReady' });
const notAllowed = (): Promise<WarmAttempt> => Promise.reject(new DOMException('Requires a user gesture', 'NotAllowedError'));

describe('Gemini Nano warm-up', () => {
  it('primes one session for the visit and reports how long it took', async () => {
    const { warmup, views, calls } = scripted([primed(4_200)]);
    expect(warmup.isWarm()).toBe(false);
    await Promise.all([warmup.start(), warmup.start()]);
    await warmup.start();
    expect(calls()).toBe(1);
    expect(views).toEqual([{ status: 'warming' }, { status: 'warm', ms: 4_200 }]);
    expect(warmup.isWarm()).toBe(true);
  });

  it('does nothing when Gemini Nano is not available, and tries again when a screen opens later', async () => {
    const { warmup, calls } = scripted([notReady, primed(900)]);
    await warmup.start();
    expect(warmup.state).toEqual({ status: 'idle' });
    expect(warmup.isWarm()).toBe(false);
    await warmup.start();
    expect(calls()).toBe(2);
    expect(warmup.state).toEqual({ status: 'warm', ms: 900 });
  });

  it('waits for a tap when Chrome asks for one, then tries once more', async () => {
    const script = scripted([notAllowed, primed(1_500)]);
    await script.warmup.start();
    expect(script.warmup.state).toEqual({ status: 'waitingForTap' });
    await script.warmup.start();
    expect(script.calls()).toBe(1);
    script.tap();
    await script.warmup.start();
    expect(script.calls()).toBe(2);
    expect(script.warmup.state).toEqual({ status: 'warm', ms: 1_500 });
    expect(script.waitingForTap()).toBe(false);
  });

  it('says plainly when Gemini Nano did not start, keeps the raw error in the coach log, and tries again next time', async () => {
    const { warmup, calls } = scripted([() => Promise.reject(new Error('UnknownError: Other generic failures occurred.')), primed(700)]);
    await warmup.start();
    expect(warmup.state).toEqual({ status: 'failed', reason: WARMUP_FAILED });
    expect(WARMUP_FAILED).toBe('Gemini Nano did not start');
    expect(recentCoachLog().at(-1)?.detail).toBe('Error: UnknownError: Other generic failures occurred.');
    await warmup.start();
    expect(calls()).toBe(2);
    expect(warmup.state).toEqual({ status: 'warm', ms: 700 });
  });

  it('counts a real Gemini Nano answer as warm and clears a failed warm-up', async () => {
    const { warmup } = scripted([() => Promise.reject(new Error('busy'))]);
    await warmup.start();
    expect(warmup.state.status).toBe('failed');
    warmup.noteDeviceAnswer();
    expect(warmup.state).toEqual({ status: 'warm', ms: null });
    expect(warmup.isWarm()).toBe(true);
  });
});

describe('the warm-up call through Firebase AI Logic', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'LanguageModel');
  });

  it('opens the session a hand call opens: Gemini Nano only, the same inputs, outputs and system prompt', () => {
    const warm = warmupParams(DEVICE_HAND_SYSTEM_INSTRUCTION);
    const hand = hybridParams({ mode: 'prefer_on_device', cloudModel: 'gemini-3.5-flash-lite', systemInstruction: DEVICE_HAND_SYSTEM_INSTRUCTION, format: HAND_REPLY });
    expect(warm.mode).toBe(InferenceMode.ONLY_ON_DEVICE);
    expect(warm.inCloudParams).toBeUndefined();
    expect(warm.onDeviceParams?.createOptions).toEqual(hand.onDeviceParams?.createOptions);
    expect(warm.onDeviceParams?.promptOptions).toEqual({ responseConstraint: { type: 'boolean' } });
    expect(WARMUP_PROMPT.length).toBeLessThan(20);
  });

  it('makes no call, and so starts no download, when Chrome reports Gemini Nano as only downloadable', async () => {
    let created = 0;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: () => Promise.resolve('downloadable'),
      create: () => {
        created += 1;
        return Promise.reject(new Error('create must not be called'));
      },
    });
    const app = initializeApp({ apiKey: 'test-key', projectId: 'demo-project', appId: '1:1:web:1' }, 'warmup-test');
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    expect(await warmDeviceModel(ai, DEVICE_HAND_SYSTEM_INSTRUCTION)).toEqual({ status: 'notReady' });
    expect(created).toBe(0);
  });

  it('keeps the automatic warm-up local and does not load Firebase when its bundle is unavailable', async () => {
    const fail = (): Promise<never> => Promise.reject(new TypeError('Failed to fetch dynamically imported module'));
    let firebaseLoads = 0;
    const runtime = new CoachRuntime({
      firebase: () => { firebaseLoads += 1; return fail(); },
      firestore: fail,
    }, { nextGesture: () => undefined });
    await runtime.warmDeviceModel();
    expect(runtime.getView().warmup).toEqual({ status: 'idle' });
    expect(runtime.getView().problem).toBeNull();
    expect(runtime.getView().firebase).toBe('starting');
    expect(firebaseLoads).toBe(0);
  });
});
