import type { HybridMode } from './policy';
import { MAX_RETRY_WAIT_MS } from './retryPolicy';

/**
 * What a failed model call means for the coach, read from the SDK's error without importing the SDK:
 * where it ran, whether the same model may be asked again after a short wait, whether another model
 * may answer, and one plain sentence for the player. The SDK's own text is never shown; it goes to
 * the log only.
 *
 * App Check, permission, "API not enabled" and network errors are never retried and never passed to
 * another model: asking again cannot fix them and only spends the shared free quota.
 */

export type AttemptPlace = 'on_device' | 'in_cloud';

export type FailureKind =
  | 'deadline'
  | 'deviceUnavailable'
  | 'deviceFailed'
  | 'busy'
  | 'quota'
  | 'appCheck'
  | 'unauthorized'
  | 'denied'
  | 'notEnabled'
  | 'network'
  | 'notFound'
  | 'blocked'
  | 'other';

export interface ModelFailure {
  kind: FailureKind;
  place: AttemptPlace;
  /** The cloud model the attempt asked for. */
  cloudModel: string;
  /** HTTP status when the cloud answered with one. */
  status: number | null;
  /** The same cloud model may be asked again after at least this long (0: no server minimum); null: never. */
  retrySameAfterMs: number | null;
  /** Another model may answer: the cloud after Gemini Nano, or one other cloud model. */
  tryAnotherModel: boolean;
  /** A used-up quota: rest this model so later answers do not spend calls on it. */
  restMs: number | null;
  quotaWindow: 'daily' | 'per-minute' | null;
  /** For a deadline: how long the attempt was given. */
  deadlineMs: number | null;
}

/** The parts of a thrown error the coach reads. */
export interface ErrorFacts {
  name: string;
  message: string;
  /** Firebase AI Logic's error code, such as "fetch-error"; null for other errors. */
  code: string | null;
  status: number | null;
  details: readonly unknown[];
}

const PER_MINUTE_REST_MS = 60_000;

const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Reads an SDK error (an `AIError` with `customErrorData`) or any other thrown value. */
export function errorFacts(error: unknown): ErrorFacts {
  if (!(error instanceof Error)) return { name: 'Error', message: String(error), code: null, status: null, details: [] };
  const code: unknown = Reflect.get(error, 'code');
  const data: unknown = Reflect.get(error, 'customErrorData');
  const status: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, 'status') : undefined;
  const details: unknown = typeof data === 'object' && data !== null ? Reflect.get(data, 'errorDetails') : undefined;
  return {
    name: error.name,
    message: error.message,
    code: typeof code === 'string' ? code : null,
    status: typeof status === 'number' ? status : null,
    details: Array.isArray(details) ? (details as unknown[]) : [],
  };
}

/** Seconds from a google.rpc.RetryInfo detail ("1.28s"), as milliseconds. */
function retryInfoDelayMs(facts: ErrorFacts): number | null {
  for (const detail of facts.details) {
    if (typeof detail !== 'object' || detail === null) continue;
    const delay = textOf(Reflect.get(detail, 'retryDelay'));
    const seconds = Number.parseFloat(delay);
    if (delay !== '' && Number.isFinite(seconds)) return Math.round(seconds * 1000);
  }
  return null;
}

/** "daily" or "per-minute" from a google.rpc.QuotaFailure detail, or null. */
function quotaWindowOf(facts: ErrorFacts): 'daily' | 'per-minute' | null {
  for (const detail of facts.details) {
    if (typeof detail !== 'object' || detail === null) continue;
    const violations: unknown = Reflect.get(detail, 'violations');
    if (!Array.isArray(violations)) continue;
    for (const violation of violations as unknown[]) {
      const quotaId = typeof violation === 'object' && violation !== null ? textOf(Reflect.get(violation, 'quotaId')) : '';
      if (/PerDay/i.test(quotaId)) return 'daily';
      if (/PerMinute/i.test(quotaId)) return 'per-minute';
    }
  }
  return null;
}

const NETWORK_MESSAGE = /failed to fetch|networkerror|network request failed|load failed|err_internet_disconnected/i;

/**
 * Where a failed attempt ran. In a device-preferring mode, an error that carries an HTTP status or
 * names the cloud request came from the cloud; anything else came from Gemini Nano.
 */
export function failedAttemptPlace(facts: ErrorFacts, mode: HybridMode): AttemptPlace {
  if (mode === 'only_in_cloud') return 'in_cloud';
  if (mode === 'only_on_device') return 'on_device';
  if (
    facts.code === 'fetch-error' ||
    facts.code === 'response-error' ||
    facts.status !== null ||
    facts.message.includes('Error fetching from') ||
    NETWORK_MESSAGE.test(facts.message)
  ) {
    return 'in_cloud';
  }
  return mode === 'prefer_in_cloud' ? 'in_cloud' : 'on_device';
}

const base = (place: AttemptPlace, cloudModel: string, status: number | null): Omit<ModelFailure, 'kind' | 'retrySameAfterMs' | 'tryAnotherModel'> => ({
  place,
  cloudModel,
  status,
  restMs: null,
  quotaWindow: null,
  deadlineMs: null,
});

/** A model that did not answer within the time it was given. */
export function deadlineFailure(place: AttemptPlace, cloudModel: string, deadlineMs: number): ModelFailure {
  return { ...base(place, cloudModel, null), kind: 'deadline', retrySameAfterMs: null, tryAnotherModel: true, deadlineMs };
}

/** An HTTP status alone does not identify an App Check failure. Require an explicit attestation signal. */
function isAppCheckFailure(facts: ErrorFacts): boolean {
  if (/\bapp[\s_-]*check\b|\bapp attestation failed\b|\bapp attestation (?:was )?(?:rejected|invalid)\b/i.test(facts.message)) {
    return true;
  }
  return facts.details.some((detail) => {
    if (typeof detail !== 'object' || detail === null) return false;
    const reason = textOf(Reflect.get(detail, 'reason'));
    const domain = textOf(Reflect.get(detail, 'domain'));
    const metadata = Reflect.get(detail, 'metadata');
    const metadataText = typeof metadata === 'object' && metadata !== null
      ? Object.values(metadata as Record<string, unknown>).map(textOf).join(' ')
      : '';
    return /APP[_ -]?CHECK|APP[_ -]?ATTESTATION|ATTESTATION[_ -]?(?:FAILED|INVALID|REJECTED)/i.test(`${reason} ${metadataText}`)
      || /firebaseappcheck\.googleapis\.com/i.test(domain);
  });
}

/** What a thrown error means, by where it ran. */
export function classifyModelError(facts: ErrorFacts, place: AttemptPlace, cloudModel: string): ModelFailure {
  const status = facts.status;
  const common = base(place, cloudModel, status);
  if (place === 'on_device') {
    // The SDK's own words for "Chrome has no usable Prompt API here".
    const missing = facts.code === 'api-not-enabled' || facts.code === 'unsupported';
    return { ...common, kind: missing ? 'deviceUnavailable' : 'deviceFailed', retrySameAfterMs: null, tryAnotherModel: true };
  }
  if (facts.code === 'api-not-enabled') return { ...common, kind: 'notEnabled', retrySameAfterMs: null, tryAnotherModel: false };
  if (status === 429) {
    const delay = retryInfoDelayMs(facts);
    const window = quotaWindowOf(facts);
    if (delay !== null && delay <= MAX_RETRY_WAIT_MS && window !== 'daily') {
      return { ...common, kind: 'busy', retrySameAfterMs: delay, tryAnotherModel: true };
    }
    const restMs = window === 'daily' ? Number.POSITIVE_INFINITY : Math.max(delay ?? 0, PER_MINUTE_REST_MS);
    return { ...common, kind: 'quota', retrySameAfterMs: null, tryAnotherModel: true, restMs, quotaWindow: window };
  }
  if (status !== null && status >= 500) return { ...common, kind: 'busy', retrySameAfterMs: 0, tryAnotherModel: true };
  if ((status === 401 || status === 403) && isAppCheckFailure(facts)) {
    return { ...common, kind: 'appCheck', retrySameAfterMs: null, tryAnotherModel: false };
  }
  if (status === 401) return { ...common, kind: 'unauthorized', retrySameAfterMs: null, tryAnotherModel: false };
  if (status === 403) return { ...common, kind: 'denied', retrySameAfterMs: null, tryAnotherModel: false };
  if (status === 404) return { ...common, kind: 'notFound', retrySameAfterMs: null, tryAnotherModel: true };
  if (status !== null) return { ...common, kind: 'other', retrySameAfterMs: null, tryAnotherModel: true };
  if (facts.code === 'response-error') return { ...common, kind: 'blocked', retrySameAfterMs: null, tryAnotherModel: true };
  if (NETWORK_MESSAGE.test(facts.message)) return { ...common, kind: 'network', retrySameAfterMs: null, tryAnotherModel: false };
  return { ...common, kind: 'other', retrySameAfterMs: null, tryAnotherModel: true };
}

const seconds = (ms: number): string => `${String(Math.round(ms / 100) / 10)} s`;

/** One plain-English sentence for a failed attempt. Never quotes the SDK or the server. */
export function describeFailure(failure: ModelFailure): string {
  const name = failure.place === 'on_device' ? 'Gemini Nano' : failure.cloudModel;
  switch (failure.kind) {
    case 'deadline':
      return `${name} did not answer within ${seconds(failure.deadlineMs ?? 0)}.`;
    case 'deviceUnavailable':
      return 'This browser has no usable Gemini Nano.';
    case 'deviceFailed':
      return 'Gemini Nano could not answer.';
    case 'busy':
      return `${name} was busy.`;
    case 'quota':
      return `${name} has used its free requests ${failure.quotaWindow === 'daily' ? 'for today' : 'for now'}.`;
    case 'appCheck':
      return 'Firebase App Check rejected this cloud request. No automatic retry was sent.';
    case 'unauthorized':
      return 'The cloud service did not authorize this request. No automatic retry was sent.';
    case 'denied':
      return 'The cloud service denied this request. No automatic retry was sent.';
    case 'notEnabled':
      return 'Firebase AI Logic is not switched on for this project.';
    case 'network':
      return 'The cloud could not be reached (no connection).';
    case 'notFound':
      return `${name} is not available to this project.`;
    case 'blocked':
      return `${name} returned no usable answer.`;
    case 'other':
      return `${name} could not answer.`;
  }
}

/**
 * Notes with repeats folded: "gemini-3.5-flash-lite was busy." three times in a row (a busy model
 * asked again) reads "gemini-3.5-flash-lite was busy (3 tries)."
 */
export function foldRepeatedNotes(notes: readonly string[]): string[] {
  const folded: { note: string; count: number }[] = [];
  for (const note of notes) {
    const last = folded.at(-1);
    if (last !== undefined && last.note === note) last.count += 1;
    else folded.push({ note, count: 1 });
  }
  return folded.map(({ note, count }) => (count === 1 ? note : `${note.replace(/[.!?]$/, '')} (${String(count)} tries).`));
}

/**
 * Cloud models resting after a used-up quota, for the whole visit. A rested model is skipped, so a
 * used-up quota costs one failed call, not one per hand.
 */
export class CloudRest {
  private readonly until = new Map<string, number>();

  rest(model: string, untilMs: number): void {
    this.until.set(model, Math.max(untilMs, this.until.get(model) ?? 0));
  }

  resting(nowMs: number): Set<string> {
    const resting = new Set<string>();
    for (const [model, until] of this.until) if (until > nowMs) resting.add(model);
    return resting;
  }
}

/**
 * Gemini Nano after it timed out or was unavailable, for the rest of the visit. Later hands skip it, so
 * the cloud answers straight away (or, for an imported hand and without a network, the rule-book coach),
 * instead of waiting for Gemini Nano to fail again on every hand. A finished download clears it.
 */
export class DeviceRest {
  private why: string | null = null;

  /** Remembers the first failure; later ones change nothing. `reason` is one plain sentence, "Gemini Nano did not answer within 12 s." */
  rest(reason: string): void {
    this.why ??= reason;
  }

  /** The sentence that says why Gemini Nano is skipped; null when it is not resting. */
  reason(): string | null {
    return this.why;
  }

  clear(): void {
    this.why = null;
  }
}

/** Failures that mean Gemini Nano is not worth asking again this visit: it ran out of time, or Chrome has none to give. */
export function restsDevice(failure: ModelFailure): boolean {
  return failure.place === 'on_device' && (failure.kind === 'deadline' || failure.kind === 'deviceUnavailable');
}
