import type { DeviceModelState, ModelCall, ModelPort } from './coach';
import type { WarmAttempt } from './warmup';

const ENGLISH_TEXT = [{ type: 'text' as const, languages: ['en'] }];
const WARMUP_PROMPT = 'Answer true.';
const AVAILABILITY_TIMEOUT_MS = 4_000;

interface PromptSession {
  prompt: (input: string, options?: Record<string, unknown>) => Promise<string>;
  destroy?: () => void;
}

interface LanguageModelApi {
  availability: (options: { expectedInputs: typeof ENGLISH_TEXT; expectedOutputs: typeof ENGLISH_TEXT }) => Promise<string>;
  create: (options?: Record<string, unknown>) => Promise<PromptSession>;
}

function languageModelApi(): LanguageModelApi | null {
  const api: unknown = Reflect.get(globalThis, 'LanguageModel');
  if ((typeof api !== 'function' && (typeof api !== 'object' || api === null))) return null;
  const availability = Reflect.get(api, 'availability');
  const create = Reflect.get(api, 'create');
  if (typeof availability !== 'function' || typeof create !== 'function') return null;
  return {
    availability: (options) => Promise.resolve(Reflect.apply(availability, api, [options]) as unknown).then(String),
    create: (options) => Promise.resolve(Reflect.apply(create, api, [options]) as Promise<PromptSession>),
  };
}

export function hasNativePromptApi(): boolean {
  return languageModelApi() !== null;
}

/** Reads the browser's local model state without initializing Firebase or contacting a server. */
export async function readDeviceModelState(): Promise<DeviceModelState> {
  const api = languageModelApi();
  if (api === null) return 'unsupported';
  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const state = await Promise.race([
      api.availability({ expectedInputs: ENGLISH_TEXT, expectedOutputs: ENGLISH_TEXT }),
      new Promise<string>((resolve) => {
        timer = setTimeout(() => resolve('unavailable'), AVAILABILITY_TIMEOUT_MS);
      }),
    ]).finally(() => clearTimeout(timer));
    if (state === 'available' || state === 'downloadable' || state === 'downloading' || state === 'unavailable') return state;
    return 'unavailable';
  } catch {
    return 'unavailable';
  }
}

function createOptions(systemInstruction: string, signal?: AbortSignal): Record<string, unknown> {
  return {
    expectedInputs: ENGLISH_TEXT,
    expectedOutputs: ENGLISH_TEXT,
    initialPrompts: [{ role: 'system', content: [{ type: 'text', value: systemInstruction }] }],
    ...(signal === undefined ? {} : { signal }),
  };
}

function promptOptions(call: ModelCall): Record<string, unknown> {
  return {
    responseConstraint: call.format.deviceConstraint,
    ...(call.format.promptNamesFields ? { omitResponseConstraintInput: true } : {}),
    ...(call.signal === undefined ? {} : { signal: call.signal }),
  };
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted === true) throw signal.reason ?? new DOMException('Aborted', 'AbortError');
}

/** A strict local-only port for builds without Firebase configuration. */
export const nativeDeviceModelPort: ModelPort = async (call) => {
  if (call.mode !== 'only_on_device') throw new Error('Cloud inference is not configured in this build.');
  throwIfAborted(call.signal);
  const state = await readDeviceModelState();
  if (state !== 'available') throw new Error(`Gemini Nano is ${state}.`);
  const api = languageModelApi();
  if (api === null) throw new Error('The Prompt API is unavailable in this browser.');
  const session = await api.create(createOptions(call.systemInstruction, call.signal));
  try {
    throwIfAborted(call.signal);
    const text = await session.prompt(call.prompt, promptOptions(call));
    return { text: String(text), source: 'on_device' };
  } finally {
    session.destroy?.();
  }
};

/** Loads one local session only when Chrome already reports the model as available. */
export async function warmNativeDeviceModel(
  systemInstruction: string,
  now: () => number = () => performance.now(),
): Promise<WarmAttempt> {
  if ((await readDeviceModelState()) !== 'available') return { status: 'notReady' };
  const api = languageModelApi();
  if (api === null) return { status: 'notReady' };
  const started = now();
  const session = await api.create(createOptions(systemInstruction));
  try {
    await session.prompt(WARMUP_PROMPT, { responseConstraint: { type: 'boolean' } });
    return { status: 'warm', ms: Math.max(0, Math.round(now() - started)), keeper: session };
  } catch (error) {
    session.destroy?.();
    throw error;
  }
}

/** Starts model creation synchronously, so an explicit download-button click keeps its user activation. */
export function downloadNativeDeviceModel(onProgress: (share: number) => void): Promise<void> {
  const api = languageModelApi();
  if (api === null) return Promise.reject(new Error('The Prompt API is unavailable in this browser.'));
  const options: Record<string, unknown> = {
    expectedInputs: ENGLISH_TEXT,
    expectedOutputs: ENGLISH_TEXT,
    monitor: (monitor: EventTarget) => {
      monitor.addEventListener('downloadprogress', (event) => {
        const loaded = Number(Reflect.get(event, 'loaded'));
        if (Number.isFinite(loaded)) onProgress(Math.min(1, Math.max(0, loaded)));
      });
    },
  };
  const creation = api.create(options);
  return creation.then((session) => {
    session.destroy?.();
  });
}
