import { logCoachWarning } from './log';

/**
 * Gemini Nano's warm-up for the visit, without the SDK (the call arrives as `warm`), so every state is
 * unit-tested.
 *
 * Chrome loads Gemini Nano into memory when the first session is created, and "the model is unloaded
 * after a period of time if there are no living sessions"; keeping "one empty session alive ... keeps
 * the model ready to use" (https://developer.chrome.com/docs/ai/session-management). Firebase AI Logic
 * opens a new session for every call, so without a warm-up the first hand of a visit pays the model's
 * load inside its own deadline. The warm-up opens one session as soon as Play Table or Stats opens,
 * primes it with a one-token prompt, and keeps it for the visit.
 *
 * It runs only when Chrome reports Gemini Nano as available at that moment (`warm` reads it again on
 * every try), so it never starts a download: that stays on the **Download Gemini Nano** button. If
 * Chrome refuses the session until the player interacts with the page (`NotAllowedError`), the
 * warm-up waits for the next tap or key press and tries once more.
 */

export type WarmupView =
  | { status: 'idle' }
  | { status: 'warming' }
  /** Chrome asked for a tap or key press first; the next one starts the warm-up again. */
  | { status: 'waitingForTap' }
  /** `ms`: how long the warm-up took; null when a real Gemini Nano answer warmed the model instead. */
  | { status: 'warm'; ms: number | null }
  | { status: 'failed'; reason: string };

/** One try: a primed session held by `keeper`, or nothing done because Gemini Nano is not available now. */
export type WarmAttempt = { status: 'warm'; ms: number; keeper: object } | { status: 'notReady' };

export interface WarmupDeps {
  /** Reads Chrome's availability again and, only when Gemini Nano is available, opens and primes a session. */
  warm: () => Promise<WarmAttempt>;
  /** Runs `retry` once, on the player's next tap or key press. */
  nextGesture: (retry: () => void) => void;
  onChange: (view: WarmupView) => void;
}

/** The small status shown when the warm-up failed. */
export const WARMUP_FAILED = 'Gemini Nano did not start';

function needsGesture(error: unknown): boolean {
  return typeof error === 'object' && error !== null && Reflect.get(error, 'name') === 'NotAllowedError';
}

export class DeviceWarmup {
  private view: WarmupView = { status: 'idle' };
  /** The model object whose session keeps Gemini Nano loaded; held for the visit, never read for anything else. */
  private keeper: object | null = null;
  /** Gemini Nano answered a real call in this visit. */
  private answered = false;
  private running: Promise<void> | null = null;

  constructor(private readonly deps: WarmupDeps) {}

  get state(): WarmupView {
    return this.view;
  }

  /** Warms Gemini Nano once for the visit; later calls share the same try. A failed try is tried again on the next call. Never rejects. */
  start(): Promise<void> {
    if (this.keeper !== null || this.view.status === 'waitingForTap') return Promise.resolve();
    this.running ??= this.attempt().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Gemini Nano answered a real call: the model is loaded, whatever the warm-up did. */
  noteDeviceAnswer(): void {
    this.answered = true;
    if (this.view.status !== 'warm' && this.view.status !== 'warming') this.set({ status: 'warm', ms: null });
  }

  /** Whether Gemini Nano should answer without loading first: a primed session is held, or it already answered in this visit. */
  isWarm(): boolean {
    return this.keeper !== null || this.answered;
  }

  private async attempt(): Promise<void> {
    this.set({ status: 'warming' });
    try {
      const result = await this.deps.warm();
      if (result.status === 'notReady') {
        this.set(this.answered ? { status: 'warm', ms: null } : { status: 'idle' });
        return;
      }
      this.keeper = result.keeper;
      this.set({ status: 'warm', ms: result.ms });
    } catch (error) {
      if (needsGesture(error)) {
        this.set({ status: 'waitingForTap' });
        this.deps.nextGesture(() => {
          this.set({ status: 'idle' });
          void this.start();
        });
        return;
      }
      logCoachWarning('Gemini Nano warm-up failed', error);
      this.set(this.answered ? { status: 'warm', ms: null } : { status: 'failed', reason: WARMUP_FAILED });
    }
  }

  private set(view: WarmupView): void {
    this.view = view;
    this.deps.onChange(view);
  }
}

/** Runs `retry` once on the next pointer press or key press anywhere on the page. */
export function nextGestureOnWindow(retry: () => void): void {
  if (typeof window === 'undefined') return;
  const once = (): void => {
    window.removeEventListener('pointerdown', once, true);
    window.removeEventListener('keydown', once, true);
    retry();
  };
  window.addEventListener('pointerdown', once, true);
  window.addEventListener('keydown', once, true);
}
