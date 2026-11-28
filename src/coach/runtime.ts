import { loadCoachAnswer, saveCoachAnswer } from '../storage/handStore';
import { HandAnswerCache } from './answerCache';
import type { CoachEnvironment, DeviceModelState } from './coach';
import { downloadNativeDeviceModel, hasNativePromptApi, nativeDeviceModelPort, readDeviceModelState, warmNativeDeviceModel } from './deviceModel';
import { CloudRest, DeviceRest } from './failures';
import type { FirebaseRuntime } from './firebase';
import type { SavedReview } from './firestore';
import { logCoachWarning } from './log';
import { DEFAULT_COACH_POLICY, type CoachPolicy } from './policy';
import { DEVICE_HAND_SYSTEM_INSTRUCTION } from './prompts';
import type { ReviewDocument } from './sessionReview';
import { DeviceWarmup, nextGestureOnWindow, type WarmAttempt, type WarmupView } from './warmup';

/**
 * The coach's link to Firebase for the whole visit: started once, read by every screen
 * through `useSyncExternalStore`. Screens never touch the Firebase SDK themselves, and the SDK
 * is loaded as its own chunk after the first screen is up.
 *
 * That chunk can fail to load: offline before the first hand ended, or a new deploy replaced the
 * file under an open tab. Then every answer comes from the rule-book coach with a plain reason, and
 * the next request tries the import again; nothing waits forever and no click does nothing.
 *
 * Gemini Nano is warmed up once Play Table or Stats opens (`warmDeviceModel`, see `warmup.ts`), so the
 * first hand of a visit does not wait for Chrome to load the model.
 */

type FirebaseModule = typeof import('./firebase');
type FirestoreModule = typeof import('./firestore');

export interface RuntimeLoaders {
  firebase: () => Promise<FirebaseModule>;
  firestore: () => Promise<FirestoreModule>;
}

export interface RuntimeOptions {
  /** Runs `retry` once on the player's next tap or key press; the page's own listeners by default. */
  nextGesture?: (retry: () => void) => void;
}

/** An import kept once it worked; a failed one is forgotten, so the next call tries again. */
function rememberedImport<Module>(load: () => Promise<Module>): () => Promise<Module> {
  let pending: Promise<Module> | null = null;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = null;
      throw error;
    });
    return pending;
  };
}

const DEFAULT_LOADERS: RuntimeLoaders = {
  firebase: () => import('./firebase'),
  firestore: () => import('./firestore'),
};

/** Why the AI is off when the app's Firebase part could not be loaded. */
export const AI_NOT_LOADED_REASON = 'The AI part of the app could not load (no connection, or the app was just updated).';

export type DownloadState =
  | { status: 'idle' }
  | { status: 'downloading'; share: number }
  | { status: 'failed'; reason: string };

export interface CoachRuntimeView {
  firebase: 'starting' | FirebaseRuntime['status'];
  /** Why Firebase failed or why saving is off; null when all is well. */
  problem: string | null;
  signedIn: boolean;
  policy: CoachPolicy;
  deviceModel: DeviceModelState | 'checking';
  download: DownloadState;
  /** Gemini Nano's warm-up for this visit. */
  warmup: WarmupView;
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine);

export class CoachRuntime {
  private starting: Promise<FirebaseRuntime> | null = null;
  private view: CoachRuntimeView = {
    firebase: 'starting',
    problem: null,
    signedIn: false,
    policy: DEFAULT_COACH_POLICY,
    deviceModel: 'checking',
    download: { status: 'idle' },
    warmup: { status: 'idle' },
  };
  private readonly listeners = new Set<() => void>();
  private readonly loadFirebase: () => Promise<FirebaseModule>;
  private readonly loadFirestore: () => Promise<FirestoreModule>;
  /** Cloud models resting after a used-up quota, for the whole visit. */
  private readonly cloudRest = new CloudRest();
  /** Gemini Nano after a timeout or an "unavailable", for the whole visit. */
  private readonly deviceRest = new DeviceRest();
  /** Checked model answers per hand, in this browser's database. */
  readonly answers = new HandAnswerCache({ load: loadCoachAnswer, save: saveCoachAnswer });
  private readonly warmup: DeviceWarmup;

  constructor(loaders: RuntimeLoaders = DEFAULT_LOADERS, options: RuntimeOptions = {}) {
    this.loadFirebase = rememberedImport(loaders.firebase);
    this.loadFirestore = rememberedImport(loaders.firestore);
    this.warmup = new DeviceWarmup({
      warm: () => this.warmOnce(),
      nextGesture: options.nextGesture ?? nextGestureOnWindow,
      onChange: (warmup) => {
        this.update({ warmup });
      },
    });
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    void this.ready();
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getView = (): CoachRuntimeView => this.view;

  /** Starts Firebase once; later calls get the same result. A chunk that failed to load is tried again next time. Never rejects. */
  ready(): Promise<FirebaseRuntime> {
    if (this.starting === null) {
      const starting = this.loadFirebase().then(
        async (firebase) => {
          const runtime = await firebase.startFirebase(import.meta.env, import.meta.env.DEV);
          this.update({
            firebase: runtime.status,
            problem: runtime.status === 'failed' ? runtime.reason : runtime.status === 'ready' ? runtime.authProblem : null,
            signedIn: runtime.status === 'ready' && runtime.userId !== null,
            policy: runtime.status === 'ready' ? runtime.policy : DEFAULT_COACH_POLICY,
          });
          void this.refreshDeviceModel();
          return runtime;
        },
        (error: unknown): FirebaseRuntime => {
          logCoachWarning('The Firebase chunk did not load', error);
          // Forget the failure, so the next request tries the import again.
          this.starting = null;
          this.update({ firebase: 'failed', problem: AI_NOT_LOADED_REASON, deviceModel: 'unavailable' });
          void this.refreshDeviceModel();
          return { status: 'failed', reason: AI_NOT_LOADED_REASON };
        },
      );
      this.starting = starting;
      return starting;
    }
    return this.starting;
  }

  /** What the coach needs for one call, after start-up has finished. Never rejects. */
  async environment(): Promise<CoachEnvironment> {
    const offline = (portProblem: string | undefined): CoachEnvironment => ({
      port: null,
      cloudReady: false,
      policy: DEFAULT_COACH_POLICY,
      online: isOnline,
      portProblem,
    });
    const runtime = await this.ready();
    if (runtime.status !== 'ready') {
      if (hasNativePromptApi()) return this.localEnvironment();
      return offline(runtime.status === 'failed' ? AI_NOT_LOADED_REASON : undefined);
    }
    let firebase: FirebaseModule;
    try {
      firebase = await this.loadFirebase();
    } catch (error) {
      logCoachWarning('The Firebase chunk did not load', error);
      if (hasNativePromptApi()) return this.localEnvironment();
      return offline(AI_NOT_LOADED_REASON);
    }
    // Chrome's answer can change during a visit (a download finishes, the model is evicted): read it again until it is ready.
    if (this.view.deviceModel !== 'available') await this.refreshDeviceModel();
    const port = firebase.firebaseModelPort(runtime.ai);
    return {
      port: async (call) => {
        const reply = await port(call);
        if (reply.source === 'on_device') this.warmup.noteDeviceAnswer();
        return reply;
      },
      policy: runtime.policy,
      cloudReady: true,
      online: isOnline,
      localDeviceApi: hasNativePromptApi(),
      deviceModel: () => (this.view.deviceModel === 'checking' ? 'unavailable' : this.view.deviceModel),
      deviceWarm: () => this.warmup.isWarm(),
      cloudRest: this.cloudRest,
      deviceRest: this.deviceRest,
    };
  }

  /**
   * Warms Gemini Nano for the visit when Chrome reports it as available: call it when a screen that
   * explains hands opens. Does nothing without Firebase, with the coach switched off, or without a ready
   * Gemini Nano. Never rejects; a failure shows as a small status in the coach card.
   */
  warmDeviceModel(): Promise<void> {
    return this.warmup.start();
  }

  private async localEnvironment(): Promise<CoachEnvironment> {
    if (this.view.deviceModel === 'checking') await this.refreshDeviceModel();
    return {
      port: async (call) => {
        const reply = await nativeDeviceModelPort(call);
        if (reply.source === 'on_device') this.warmup.noteDeviceAnswer();
        return reply;
      },
      cloudReady: false,
      localDeviceApi: true,
      policy: { ...DEFAULT_COACH_POLICY, tableHandMode: 'only_on_device' },
      online: isOnline,
      deviceModel: () => (this.view.deviceModel === 'checking' ? 'unavailable' : this.view.deviceModel),
      deviceWarm: () => this.warmup.isWarm(),
      deviceRest: this.deviceRest,
    };
  }

  private async warmOnce(): Promise<WarmAttempt> {
    const runtime = await this.ready();
    if (runtime.status !== 'ready') {
      const attempt = await warmNativeDeviceModel(DEVICE_HAND_SYSTEM_INSTRUCTION);
      if (attempt.status === 'notReady') await this.refreshDeviceModel();
      else if (this.view.deviceModel !== 'available') this.update({ deviceModel: 'available' });
      return attempt;
    }
    if (!runtime.policy.enabled) return { status: 'notReady' };
    const firebase = await this.loadFirebase();
    const attempt = await firebase.warmDeviceModel(runtime.ai, DEVICE_HAND_SYSTEM_INSTRUCTION);
    if (attempt.status === 'notReady') await this.refreshDeviceModel();
    else if (this.view.deviceModel !== 'available') this.update({ deviceModel: 'available' });
    return attempt;
  }

  /** Reads Chrome's Gemini Nano state again. Never rejects: without the chunk there is no usable Nano. */
  async refreshDeviceModel(): Promise<void> {
    try {
      this.update({ deviceModel: await readDeviceModelState() });
    } catch (error) {
      logCoachWarning('Gemini Nano state could not be read', error);
      this.update({ deviceModel: 'unavailable' });
    }
  }

  /** Starts the local Prompt API download synchronously from the explicit download-button click. */
  downloadModel(): Promise<void> {
    if (this.view.download.status === 'downloading') return Promise.resolve();
    this.update({ download: { status: 'downloading', share: 0 } });
    let download: Promise<void>;
    try {
      download = downloadNativeDeviceModel((share) => {
        this.update({ download: { status: 'downloading', share } });
      });
    } catch (error) {
      download = Promise.reject(error);
    }
    return download
      .then(() => {
        this.update({ download: { status: 'idle' } });
        this.deviceRest.clear();
      })
      .catch((error: unknown) => {
        logCoachWarning('Gemini Nano download failed', error);
        this.update({ download: { status: 'failed', reason: messageOf(error) } });
      })
      .then(async () => {
        await this.refreshDeviceModel();
        if (this.view.deviceModel === 'available') void this.warmup.start();
      });
  }

  /** Saves a study plan for the anonymous user; resolves to the stored id or the reason it was not stored. */
  async saveReview(review: ReviewDocument): Promise<{ saved: true; id: string } | { saved: false; reason: string }> {
    const runtime = await this.ready();
    if (runtime.status !== 'ready') return { saved: false, reason: 'the study history needs the AI part of the app, which is not loaded.' };
    if (runtime.userId === null) {
      logCoachWarning('Study plan not saved: anonymous sign-in failed', runtime.authProblem);
      return { saved: false, reason: 'sign-in did not work in this browser.' };
    }
    try {
      const firestore = await this.loadFirestore();
      return { saved: true, id: await firestore.saveReview(runtime.app, runtime.userId, review) };
    } catch (error) {
      logCoachWarning('Study plan not saved', error);
      return { saved: false, reason: 'the study history could not be reached.' };
    }
  }

  /** The latest saved study plans; empty when they cannot be read. Never rejects. */
  async loadReviews(count: number): Promise<SavedReview[]> {
    const runtime = await this.ready();
    if (runtime.status !== 'ready' || runtime.userId === null) return [];
    try {
      const firestore = await this.loadFirestore();
      return await firestore.loadReviews(runtime.app, runtime.userId, count);
    } catch (error) {
      logCoachWarning('Saved study plans could not be read', error);
      return [];
    }
  }

  private update(changes: Partial<CoachRuntimeView>): void {
    this.view = { ...this.view, ...changes };
    for (const listener of this.listeners) listener();
  }
}

export const coachRuntime = new CoachRuntime();
