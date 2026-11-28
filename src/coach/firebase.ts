import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type AI,
  type GenerativeModel,
  type HybridParams,
  type LanguageModelPromptOptions,
} from 'firebase/ai';
import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from 'firebase/app-check';
import { getAuth, signInAnonymously, type Auth } from 'firebase/auth';
import { fetchAndActivate, getAll, getRemoteConfig } from 'firebase/remote-config';
import type { ModelCall, ModelPort } from './coach';
import { readDeviceModelState } from './deviceModel';
import { chooseAppCheck, readFirebaseRuntimeSettings, type AppCheckPlan, type EnvRecord } from './firebaseConfig';
import { DEFAULT_COACH_POLICY, policyFromRemoteValues, REMOTE_CONFIG_DEFAULTS, type CoachPolicy } from './policy';
import type { WarmAttempt } from './warmup';

/**
 * Firebase start-up for the coach, in the order the SDK requires:
 * app, App Check, Auth (anonymous sign-in), Remote Config, then AI Logic last.
 * Firestore is loaded only when a study plan is saved or read (see firestore.ts).
 * Each step that can fail offline or unconfigured is caught, and what failed is kept so the
 * app can say why it is answering with the offline coach.
 */

export type FirebaseRuntime =
  | { status: 'notConfigured' }
  | { status: 'failed'; reason: string }
  | {
      status: 'ready';
      app: FirebaseApp;
      ai: AI;
      auth: Auth;
      appCheck: AppCheckPlan['kind'];
      userId: string | null;
      /** Why anonymous sign-in failed, when it did: saving study plans then stays off. */
      authProblem: string | null;
      policy: CoachPolicy;
    };

const ENGLISH_TEXT = [{ type: 'text' as const, languages: ['en'] }];
const MAX_OUTPUT_TOKENS = 2048;
const REMOTE_CONFIG_TIMEOUT_MS = 6000;

export { readDeviceModelState } from './deviceModel';

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function startAppCheck(app: FirebaseApp, plan: AppCheckPlan): void {
  switch (plan.kind) {
    case 'debug':
      // The SDK reads this global before App Check starts; `true` makes it print a token to register in the console.
      Reflect.set(globalThis, 'FIREBASE_APPCHECK_DEBUG_TOKEN', plan.token);
      initializeAppCheck(app, {
        // In debug mode the SDK exchanges the debug token itself and never asks this provider.
        provider: new CustomProvider({
          getToken: () => Promise.reject(new Error('App Check runs in debug mode in this build')),
        }),
        isTokenAutoRefreshEnabled: true,
      });
      return;
    case 'recaptchaEnterprise':
      initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(plan.siteKey), isTokenAutoRefreshEnabled: true });
      return;
    case 'recaptchaV3':
      initializeAppCheck(app, { provider: new ReCaptchaV3Provider(plan.siteKey), isTokenAutoRefreshEnabled: true });
      return;
    case 'off':
      return;
  }
}

async function readPolicy(app: FirebaseApp, isDevBuild: boolean): Promise<CoachPolicy> {
  try {
    const remoteConfig = getRemoteConfig(app);
    remoteConfig.defaultConfig = { ...REMOTE_CONFIG_DEFAULTS };
    remoteConfig.settings = {
      fetchTimeoutMillis: REMOTE_CONFIG_TIMEOUT_MS,
      minimumFetchIntervalMillis: isDevBuild ? 60_000 : 3_600_000,
    };
    let fetched = true;
    try {
      await fetchAndActivate(remoteConfig);
    } catch {
      // Offline or no template yet: the defaults above stay active.
      fetched = false;
    }
    const values: Record<string, string> = {};
    for (const [key, value] of Object.entries(getAll(remoteConfig))) values[key] = value.asString();
    const policy = policyFromRemoteValues(values);
    return fetched ? policy : { ...policy, source: 'defaults' };
  } catch {
    return { ...DEFAULT_COACH_POLICY };
  }
}

/** Starts Firebase for this build. Resolves, never rejects. */
export async function startFirebase(
  env: EnvRecord,
  isDevBuild: boolean,
  options: Parameters<typeof readFirebaseRuntimeSettings>[1] = {},
): Promise<FirebaseRuntime> {
  const settings = await readFirebaseRuntimeSettings(env, options);
  if (settings === null) return { status: 'notConfigured' };
  try {
    const app = initializeApp(settings.config);
    const plan = chooseAppCheck(env, isDevBuild, settings);
    startAppCheck(app, plan);
    const auth = getAuth(app);
    let userId: string | null = null;
    let authProblem: string | null = null;
    try {
      userId = (await signInAnonymously(auth)).user.uid;
    } catch (error) {
      authProblem = messageOf(error);
    }
    const policy = await readPolicy(app, isDevBuild);
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    return { status: 'ready', app, ai, auth, appCheck: plan.kind, userId, authProblem, policy };
  } catch (error) {
    return { status: 'failed', reason: messageOf(error) };
  }
}

/**
 * Chrome's prompt options beyond the SDK's type, which declares only `responseConstraint`; the SDK hands
 * `promptOptions` to `session.prompt()` as they are. `signal` stops a prompt that ran past its deadline,
 * so Gemini Nano is free for the next call; `omitResponseConstraintInput` keeps the schema out of Gemini
 * Nano's context when the prompt names the fields (https://developer.chrome.com/docs/ai/prompt-api).
 */
interface DevicePromptOptions extends LanguageModelPromptOptions {
  signal?: AbortSignal;
  omitResponseConstraintInput?: boolean;
}

/**
 * One hand or review call. The call's signal also goes to Chrome: on `create()` it closes the session
 * when the deadline passes, and on `prompt()` it stops the answer being written.
 */
export function hybridParams(call: Pick<ModelCall, 'mode' | 'cloudModel' | 'systemInstruction' | 'format' | 'signal'>): HybridParams {
  const promptOptions: DevicePromptOptions = { responseConstraint: call.format.deviceConstraint };
  if (call.format.promptNamesFields) promptOptions.omitResponseConstraintInput = true;
  if (call.signal !== undefined) promptOptions.signal = call.signal;
  return {
    mode: call.mode,
    inCloudParams: {
      model: call.cloudModel,
      systemInstruction: call.systemInstruction,
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: call.format.cloudSchema,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
    },
    onDeviceParams: {
      createOptions: {
        expectedInputs: ENGLISH_TEXT,
        expectedOutputs: ENGLISH_TEXT,
        initialPrompts: [{ role: 'system', content: [{ type: 'text', value: call.systemInstruction }] }],
        ...(call.signal === undefined ? {} : { signal: call.signal }),
      },
      promptOptions,
    },
  };
}

/** The coach's model port backed by Firebase AI Logic hybrid inference. */
export function firebaseModelPort(ai: AI): ModelPort {
  return async (call) => {
    const model = getGenerativeModel(ai, hybridParams(call));
    const result = await model.generateContent(call.prompt, call.signal === undefined ? undefined : { signal: call.signal });
    const source = result.response.inferenceSource;
    if (source !== InferenceSource.ON_DEVICE && source !== InferenceSource.IN_CLOUD) {
      throw new Error('The SDK did not report where the answer was produced');
    }
    return { text: result.response.text(), source: source === InferenceSource.ON_DEVICE ? 'on_device' : 'in_cloud' };
  };
}

/** The one prompt of the warm-up, answered with a single token (true or false). */
export const WARMUP_PROMPT = 'Answer true.';

/**
 * The warm-up's model: Gemini Nano only, the same expected inputs, outputs and system prompt as a hand
 * call, so Chrome loads the same model a hand needs; the reply is held to a JSON boolean.
 */
export function warmupParams(systemInstruction: string): HybridParams {
  return {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {
      createOptions: {
        expectedInputs: ENGLISH_TEXT,
        expectedOutputs: ENGLISH_TEXT,
        initialPrompts: [{ role: 'system', content: [{ type: 'text', value: systemInstruction }] }],
      },
      promptOptions: { responseConstraint: { type: 'boolean' } },
    },
  };
}

/**
 * Opens and primes a Gemini Nano session through Firebase AI Logic, only when Chrome reports the model
 * as available right now, so it never starts a download. The SDK keeps the session of its last call on
 * the model object (so that Chrome does not unload the model); holding the returned `keeper` keeps that
 * session, and Gemini Nano with it, loaded for the visit. `ms` runs from the call to the first answer:
 * session creation, the model's load and one token.
 */
export async function warmDeviceModel(ai: AI, systemInstruction: string, now: () => number = () => performance.now()): Promise<WarmAttempt> {
  if ((await readDeviceModelState()) !== 'available') return { status: 'notReady' };
  const started = now();
  const keeper: GenerativeModel = getGenerativeModel(ai, warmupParams(systemInstruction));
  const result = await keeper.generateContent(WARMUP_PROMPT);
  if (result.response.inferenceSource !== InferenceSource.ON_DEVICE) throw new Error('The warm-up was not answered by Gemini Nano');
  return { status: 'warm', ms: Math.max(0, Math.round(now() - started)), keeper };
}

/** Downloads Gemini Nano through Firebase AI Logic; must run from a click. */
export async function downloadDeviceModel(ai: AI, onProgress: (share: number) => void): Promise<void> {
  const model = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: { createOptions: { expectedInputs: ENGLISH_TEXT, expectedOutputs: ENGLISH_TEXT } },
  });
  await model.initializeDeviceModel((value) => {
    onProgress(Math.min(1, Math.max(0, value)));
  });
}
