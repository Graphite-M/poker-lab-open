import { ALLOWED_CLOUD_MODELS } from './policy';

/**
 * How long to wait before asking a busy cloud model again (HTTP 500/503, or 429 with a short
 * RetryInfo). Google recommends retrying transient Gemini API errors (429 and 5xx, never 400/403)
 * with exponential backoff, random jitter and a maximum number of attempts:
 * https://aistudio.google.com/docs/troubleshooting#retry-strategy (formerly
 * https://ai.google.dev/gemini-api/docs/troubleshooting), and per status code
 * https://aistudio.google.com/docs/api-errors
 *
 * Ported from the Grounded Chess coach (packages/hybrid-ai/src/retry-policy.ts), where the free tier
 * answered HTTP 500 ("high demand") for a second or two at a time on 25 Nov 2026; so the waits are
 * short, about 1.5 s and then about 4 s, and both must fit inside the answer's own deadline.
 */
export const BUSY_RETRY_BACKOFF_MS: readonly number[] = [1_500, 4_000];

/** Each wait is spread by up to ±20 % so that clients do not retry in step. */
export const BUSY_RETRY_JITTER = 0.2;

/** A 429 whose RetryInfo asks for longer than this is a used-up quota, not a busy moment. */
export const MAX_RETRY_WAIT_MS = 3_000;

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

/**
 * Milliseconds to wait before retry number `retryIndex` (0 for the first retry), or null when every
 * retry for this model has been used. Never shorter than `serverMinimumMs` (a RetryInfo delay).
 */
export function busyRetryDelayMs(retryIndex: number, serverMinimumMs: number, random: () => number): number | null {
  const base = BUSY_RETRY_BACKOFF_MS[retryIndex];
  if (base === undefined) return null;
  const spread = 1 - BUSY_RETRY_JITTER + 2 * BUSY_RETRY_JITTER * clampUnit(random());
  return Math.max(serverMinimumMs, Math.round(base * spread));
}

/**
 * A retried or extra call must still have this much of the answer's deadline left when it starts,
 * or it is not worth starting: a quarter of the deadline (3.75 s of a cloud-only hand's 15 s, 6.25 s of a
 * Gemini Nano-first hand's 25 s, 7.5 s of the review's 30 s).
 */
export function minimumRetrySliceMs(deadlineMs: number): number {
  return Math.round(deadlineMs / 4);
}

/** The free tier gives gemini-4-hydrogen the fewest requests a day, so it is asked last. */
const LAST_RESORT_CLOUD_MODELS: ReadonlySet<string> = new Set(['gemini-4-hydrogen']);

/** Allowed cloud models in the order an extra model is chosen: gemini-4-hydrogen last. */
export function cloudModelsInOrder(): string[] {
  return [
    ...ALLOWED_CLOUD_MODELS.filter((model) => !LAST_RESORT_CLOUD_MODELS.has(model)),
    ...ALLOWED_CLOUD_MODELS.filter((model) => LAST_RESORT_CLOUD_MODELS.has(model)),
  ];
}

/**
 * The one extra cloud model asked when the routed model stayed busy or ran out of quota: the first
 * allowed model not in `skip` (asked already, or resting after a used-up quota), gemini-4-hydrogen last.
 * Null when there is none. Limits "vary depending on the specific model being used"
 * (https://aistudio.google.com/docs/rate-limits), so another model can answer when one is used up.
 */
export function pickExtraCloudModel(skip: ReadonlySet<string>): string | null {
  return cloudModelsInOrder().find((model) => !skip.has(model)) ?? null;
}
