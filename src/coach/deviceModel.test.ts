import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeDeviceModelPort, readDeviceModelState, warmNativeDeviceModel, downloadNativeDeviceModel } from './deviceModel';
import { HAND_REPLY } from './prompts';

const call = {
  mode: 'only_on_device' as const,
  cloudModel: 'gemini-3.5-flash-lite',
  systemInstruction: 'Use the hand facts only.',
  prompt: 'Return the requested JSON.',
  format: HAND_REPLY,
};

afterEach(() => {
  vi.useRealTimers();
  Reflect.deleteProperty(globalThis, 'LanguageModel');
});

describe('native Prompt API adapter', () => {
  it('answers locally with the requested constraint and destroys the one-shot session', async () => {
    let created: Record<string, unknown> | undefined;
    let prompted: { text: string; options?: Record<string, unknown> } | undefined;
    let destroyed = false;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'available',
      create: async (options: Record<string, unknown>) => {
        created = options;
        return {
          prompt: async (text: string, promptOptions?: Record<string, unknown>) => {
            prompted = { text, options: promptOptions };
            return '{"questionId":"q1"}';
          },
          destroy: () => { destroyed = true; },
        };
      },
    });

    expect(await readDeviceModelState()).toBe('available');
    const reply = await nativeDeviceModelPort(call);
    expect(reply).toEqual({ text: '{"questionId":"q1"}', source: 'on_device' });
    expect(created).toMatchObject({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
      initialPrompts: [{ role: 'system', content: [{ type: 'text', value: call.systemInstruction }] }],
    });
    expect(prompted).toEqual({
      text: call.prompt,
      options: {
        responseConstraint: HAND_REPLY.deviceConstraint,
        omitResponseConstraintInput: true,
      },
    });
    expect(destroyed).toBe(true);
  });

  it('does not create a session while Chrome reports the model as downloadable', async () => {
    let created = 0;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'downloadable',
      create: async () => { created += 1; throw new Error('not expected'); },
    });
    expect(await readDeviceModelState()).toBe('downloadable');
    expect(await warmNativeDeviceModel('Use only public facts.')).toEqual({ status: 'notReady' });
    expect(created).toBe(0);
  });

  it('bounds a Prompt API availability call that never settles', async () => {
    vi.useFakeTimers();
    Reflect.set(globalThis, 'LanguageModel', {
      availability: () => new Promise<string>(() => undefined),
      create: async () => ({ prompt: async () => '' }),
    });
    const state = readDeviceModelState();
    await vi.advanceTimersByTimeAsync(4_001);
    await expect(state).resolves.toBe('unavailable');
  });

  it('destroys a warm-up session if its primer fails', async () => {
    let destroyed = false;
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'available',
      create: async () => ({
        prompt: async () => { throw new Error('synthetic prompt failure'); },
        destroy: () => { destroyed = true; },
      }),
    });
    await expect(warmNativeDeviceModel('Stay local.')).rejects.toThrow('synthetic prompt failure');
    expect(destroyed).toBe(true);
  });

  it('starts an explicit download in the same click call and reports progress', async () => {
    let created = false;
    const progressHandler: { current?: (event: Event) => void } = {};
    const progress: number[] = [];
    Reflect.set(globalThis, 'LanguageModel', {
      availability: async () => 'downloadable',
      create: (options: Record<string, unknown>) => {
        created = true;
        const monitor = options.monitor as (monitor: EventTarget) => void;
        const target = new EventTarget();
        target.addEventListener = ((type: string, listener: EventListenerOrEventListenerObject) => {
          if (type === 'downloadprogress') progressHandler.current = listener as (event: Event) => void;
        }) as typeof target.addEventListener;
        monitor(target);
        return Promise.resolve({ prompt: async () => '', destroy: () => undefined });
      },
    });
    const download = downloadNativeDeviceModel((share) => progress.push(share));
    expect(created).toBe(true);
    const event = new Event('downloadprogress');
    Reflect.set(event, 'loaded', 0.65);
    progressHandler.current?.(event);
    await download;
    expect(progress).toEqual([0.65]);
  });
});
