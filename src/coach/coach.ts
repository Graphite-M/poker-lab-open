import type { HandFacts } from './facts';
import {
  CloudRest,
  DeviceRest,
  classifyModelError,
  deadlineFailure,
  describeFailure,
  errorFacts,
  failedAttemptPlace,
  foldRepeatedNotes,
  restsDevice,
  type AttemptPlace,
  type ModelFailure,
} from './failures';
import { logCoachWarning } from './log';
import { resolveRoute, type CoachPolicy, type CoachTask, type HybridMode, type OfflineReason } from './policy';
import {
  DEVICE_HAND_SYSTEM_INSTRUCTION,
  DEVICE_HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
  HAND_SYSTEM_INSTRUCTION,
  HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
  REVIEW_REPLY,
  REVIEW_SYSTEM_INSTRUCTION,
  deviceHandPrompt,
  handReplyForQuestionIds,
  handReplyForRiverPrice,
  handPrompt,
  reviewPrompt,
  type ReplyFormat,
  type RiverPricePromptBounds,
} from './prompts';
import { busyRetryDelayMs, minimumRetrySliceMs, pickExtraCloudModel } from './retryPolicy';
import { aggregateLines, offlineStudyPlan, type SessionAggregate, type StudyPlan } from './sessionReview';
import { checkHandReply, checkPlanReply } from './replyChecks';
import { describeProblem, readReply, type VerificationResult } from './verifier';
import { DRILL_NAME } from '../text/en';
import { offlineCoachText, type CoachText } from './wording';
import { deviceLearningChoiceLines, firstActionQuestion, learningChoiceLines, learningQuestionChoices, questionSelectionContext, riverPriceGenerationBounds } from './learning';

/**
 * The hybrid coach. It never imports Firebase: the Firebase AI Logic call arrives as a
 * `ModelPort`, so the routing, the verification and the fallback are the same code in the
 * browser and in the unit tests.
 *
 * The source shown with an answer is only ever what really produced the visible text:
 * the SDK's own `inferenceSource` for a model answer, or the rule-book coach when the facts
 * were put into words by the deterministic coach, including when a model answer was rejected.
 * The label also says what left the device: nothing for Gemini Nano, the focused hand context
 * (or, for the review, the totals) for a cloud model.
 */

export type AnswerSource = 'on_device' | 'in_cloud' | 'offline';

export interface ModelCall {
  mode: HybridMode;
  cloudModel: string;
  systemInstruction: string;
  prompt: string;
  format: ReplyFormat;
  signal?: AbortSignal;
}

export interface ModelReply {
  text: string;
  /** Where the SDK says the answer was produced. */
  source: 'on_device' | 'in_cloud';
}

export type ModelPort = (call: ModelCall) => Promise<ModelReply>;

/** Why no model wrote the visible answer, so the screen can offer the right next step. */
export type OfflineCause = OfflineReason | 'routine' | 'deviceMissing' | 'failed' | 'rejected';

/** Chrome's own report on Gemini Nano, read before a device-only call. */
export type DeviceModelState = 'available' | 'downloadable' | 'downloading' | 'unavailable' | 'unsupported';

export interface CoachAnswer<Content> {
  content: Content;
  source: AnswerSource;
  /** The cloud model id, only when the cloud wrote the answer. */
  model: string | null;
  /** Why the offline coach answered instead of a model; null when the model's answer is shown. */
  fallbackReason: string | null;
  /** The kind of reason behind `fallbackReason`; null when a model's answer is shown. */
  offlineCause: OfflineCause | null;
  /** How a model's answer was reached when the first try failed ("… was busy; … answered on try 2."); null otherwise. */
  routeNote: string | null;
  /** A cloud request failed; the screen may offer one fresh, player-chosen request. */
  /** Optional for answers saved by earlier app versions. */
  cloudRetryAvailable?: boolean;
  /** When this answer was saved, for an answer reused from an earlier visit to the hand; null for a fresh one. */
  savedAt: number | null;
  latencyMs: number;
  /** The verifier's result for a model reply; null when no model replied. */
  verification: VerificationResult | null;
}

export interface CoachEnvironment {
  /** Null when Firebase AI Logic is not available in this build or failed to start. */
  port: ModelPort | null;
  /** Whether Firebase AI Logic is configured for an approved cloud route. */
  cloudReady?: boolean;
  /** Whether the native Prompt API can be used for local-only work without Firebase. */
  localDeviceApi?: boolean;
  /** Why `port` is null when it is not simply unconfigured, such as the Firebase chunk failing to load. */
  portProblem?: string;
  policy: CoachPolicy;
  online: () => boolean;
  /** Chrome's Gemini Nano state; without it a device-only call is tried and its failure explained. */
  deviceModel?: () => DeviceModelState;
  now?: () => number;
  /** Pause before a retry; `setTimeout` by default. Rejects when the signal aborts. */
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Source of the backoff jitter, in [0, 1); `Math.random` by default. */
  random?: () => number;
  /** Cloud models resting after a used-up quota, shared by every answer of the visit. */
  cloudRest?: CloudRest;
  /** Gemini Nano resting after a timeout or an "unavailable", shared by every answer of the visit. */
  deviceRest?: DeviceRest;
  /** The deadlines, in milliseconds; any left out keep `DEFAULT_TIMEOUTS`. */
  timeouts?: Partial<CoachTimeouts>;
  /** Gemini Nano is loaded for this visit (warmed up, or it has answered already); without it the first call's longer limit applies. */
  deviceWarm?: () => boolean;
}

/** One deadline per answer, retries and the extra model included; past it the rule-book coach answers. */
export interface CoachTimeouts {
  /** A hand with no Gemini Nano in its chain (the cloud only). */
  hand: number;
  /** A hand that asks Gemini Nano first, the cloud after it included; for an imported hand, all of it is Gemini Nano's. */
  handWithNano: number;
  review: number;
  /** How long Gemini Nano may take before the cloud is asked, on a loaded model. */
  nanoWarm: number;
  /** The same on the visit's first Gemini Nano call, which may still have to load the model. */
  nanoCold: number;
}

/**
 * 15 s for a hand the cloud answers, 25 s for a hand that asks Gemini Nano first, 30 s for the study plan.
 * Before the cloud is asked, Gemini Nano gets 12 s on a loaded model and 20 s on the visit's first call,
 * which may include Chrome loading the model; the cloud gets what is left.
 */
export const DEFAULT_TIMEOUTS: CoachTimeouts = { hand: 15_000, handWithNano: 25_000, review: 30_000, nanoWarm: 12_000, nanoCold: 20_000 };

export interface DeadlineInput {
  task: CoachTask;
  /** The first call is expected to run on Gemini Nano. */
  deviceFirst: boolean;
  /** The cloud may answer after Gemini Nano. */
  cloudAfter: boolean;
  /** Gemini Nano is already loaded. */
  warm: boolean;
}

/** The answer's whole deadline, and the part of it Gemini Nano may use before the cloud is asked (0: Gemini Nano is not asked first). */
export function answerDeadlines(input: DeadlineInput, timeouts: CoachTimeouts = DEFAULT_TIMEOUTS): { totalMs: number; deviceMs: number } {
  const totalMs = input.task === 'sessionReview' ? timeouts.review : input.deviceFirst ? timeouts.handWithNano : timeouts.hand;
  if (!input.deviceFirst) return { totalMs, deviceMs: 0 };
  if (!input.cloudAfter) return { totalMs, deviceMs: totalMs };
  return { totalMs, deviceMs: Math.min(totalMs, input.warm ? timeouts.nanoWarm : timeouts.nanoCold) };
}

/** No model call is started with less time than this left. */
const MIN_CALL_MS = 1_000;

/** Calls per answer at most: Gemini Nano, a routed cloud model with two short retries, and one extra model. */
const MAX_MODEL_CALLS = 5;

/** A model that has not answered in time. */
class DeadlineError extends Error {
  constructor(readonly ms: number) {
    super(`No answer within ${String(Math.round(ms / 1000))} s`);
    this.name = 'DeadlineError';
  }
}

/**
 * Runs a model call with a deadline. The call gets a signal that aborts when the caller aborts or the
 * deadline passes, and the deadline wins even if the call ignores its signal, so no screen waits forever.
 */
function withDeadline<Result>(work: (signal: AbortSignal) => Promise<Result>, ms: number, outer?: AbortSignal): Promise<Result> {
  const controller = new AbortController();
  const forward = (): void => {
    controller.abort(outer?.reason);
  };
  outer?.addEventListener('abort', forward, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError(ms));
    }, ms);
    // `resolve` is never called: the deadline can only fail the race.
    void resolve;
  });
  return Promise.race([work(controller.signal), deadline]).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener('abort', forward);
  });
}

/** Waits `ms`, or rejects at once when the signal aborts. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
      return;
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(signal.reason instanceof Error ? signal.reason : new Error('Aborted'));
      },
      { once: true },
    );
  });
}

export const ON_DEVICE_LABEL = 'Gemini Nano · kept on this device';
export const OFFLINE_LABEL = 'Rule-book coach · no AI';

/** What a cloud call carried: one hand's focused context, or the session totals. */
export type SentContent = 'focus' | 'totals';

/** The source line shown with an answer, from what actually produced it and what left the device. */
export function sourceLabel(answer: Pick<CoachAnswer<unknown>, 'source' | 'model'>, sent: SentContent = 'focus'): string {
  if (answer.source === 'on_device') return ON_DEVICE_LABEL;
  if (answer.source === 'in_cloud') return `${sent === 'focus' ? 'Focus details' : 'Totals'} sent to ${answer.model ?? 'Gemini'}`;
  return OFFLINE_LABEL;
}

const OFFLINE_REASON: Record<OfflineReason, string> = {
  disabled: 'The AI coach is switched off for now.',
  notConfigured: 'Firebase AI Logic is not set up in this build.',
  offline: 'No network, and this task needs the cloud.',
  needsConsent: 'The session review is sent only when you ask for it.',
};

/** Why Gemini Nano cannot answer here, by Chrome's report. */
const NANO_MISSING: Record<Exclude<DeviceModelState, 'available'>, string> = {
  downloadable: 'Gemini Nano is not downloaded in this Chrome yet',
  downloading: 'Gemini Nano is still downloading',
  unavailable: 'This browser has no Gemini Nano',
  unsupported: 'This browser has no Gemini Nano',
};

const DEVICE_ONLY_TAIL: Record<CoachTask, string> = {
  importedHand: ', and imported hands stay on your device. The rule-book coach explained this one.',
  tableHand: ', and there is no network. The rule-book coach explained this one.',
  sessionReview: '. The rule-book coach wrote this plan.',
};

/** What one call is told, and the lines its answer is checked against. */
interface Wording {
  systemInstruction: string;
  prompt: string;
  lines: string[];
}

interface TaskSpec<Content> extends Wording {
  task: CoachTask;
  /** The shorter wording for a call expected to run on Gemini Nano; the full one otherwise. */
  device?: Wording;
  /** The last sentence of a reason when the rule-book coach answers ("… explained this hand."). */
  offlineTail: string;
  /** A hand with nothing a model could add: the rule-book coach answers and no model is asked. */
  routine: boolean;
  consented: boolean;
  /** A player explicitly chose to resend the same facts after a failed cloud request. */
  retryCloud?: boolean;
  format: ReplyFormat;
  offline: Content;
  fromValues: (values: Record<string, string>) => Content;
  /** Every check of a reply against the exact lines its call was given (`replyChecks.ts`). */
  check: (content: Content, lines: readonly string[]) => VerificationResult;
}

interface Attempt {
  mode: HybridMode;
  cloudModel: string;
  /** Where this call is expected to run: decides its wording, Gemini Nano's part of the deadline and the label of a timeout. */
  place: AttemptPlace;
}

/**
 * Runs one answer through the model chain, all within the answer's deadline (`answerDeadlines`):
 * the routed call (Gemini Nano first in a device-preferring mode, in its shorter wording); after a Gemini Nano failure, the
 * routed cloud model only when the task policy and player's consent allow it; a busy cloud model again after a short wait;
 * one other allowed cloud model when the routed one stayed busy or ran out of quota; then the rule-book coach.
 * Access and App Check refusals stop the chain. A player may choose a fresh
 * request from the answer screen. A reply that fails the verifier is never shown and is not asked again.
 */
async function runTask<Content>(spec: TaskSpec<Content>, env: CoachEnvironment, signal?: AbortSignal): Promise<CoachAnswer<Content>> {
  const now = env.now ?? Date.now;
  const wait = env.wait ?? sleep;
  const random = env.random ?? Math.random;
  const started = now();
  const answer = (
    content: Content,
    source: AnswerSource,
    model: string | null,
    verification: VerificationResult | null,
    routeNote: string | null = null,
    cloudRetryAvailable = false,
  ): CoachAnswer<Content> => ({
    content,
    source,
    model,
    fallbackReason: null,
    offlineCause: null,
    routeNote,
    cloudRetryAvailable,
    savedAt: null,
    verification,
    latencyMs: Math.max(0, now() - started),
  });
  const offline = (
    cause: OfflineCause,
    reason: string,
    verification: VerificationResult | null = null,
    cloudRetryAvailable = false,
  ): CoachAnswer<Content> => ({
    ...answer(spec.offline, 'offline', null, verification, null, cloudRetryAvailable),
    fallbackReason: reason,
    offlineCause: cause,
  });

  const online = env.online();
  const cloudReady = env.cloudReady ?? env.port !== null;
  const cloudMode = spec.task === 'tableHand' ? env.policy.tableHandMode : env.policy.reviewMode;
  const retryCloudAllowed = spec.retryCloud === true && env.policy.enabled && cloudMode !== 'only_on_device';
  const policy = retryCloudAllowed
    ? { ...env.policy, tableHandMode: 'only_in_cloud' as const, reviewMode: 'only_in_cloud' as const }
    : env.policy;
  const route = resolveRoute({
    task: spec.task,
    policy,
    aiReady: cloudReady,
    localDeviceApi: env.localDeviceApi ?? false,
    online,
    consented: spec.consented,
  });
  if (route.kind === 'offline' || env.port === null) {
    const reason = route.kind === 'offline' ? route.reason : 'notConfigured';
    if (reason === 'notConfigured' && env.portProblem !== undefined) return offline('failed', `${env.portProblem} ${spec.offlineTail}`);
    return offline(reason, OFFLINE_REASON[reason]);
  }
  if (spec.routine) return offline('routine', ROUTINE_REASON);
  // A device-only call cannot work without Gemini Nano: say so at once instead of waiting for the SDK.
  const device = env.deviceModel?.() ?? 'available';
  let deviceOnlyTail = DEVICE_ONLY_TAIL[spec.task];
  if (spec.task === 'tableHand' && online) {
    deviceOnlyTail = cloudReady
      ? '. This hand is set to use the on-device coach only. The rule-book coach explained it.'
      : '. Cloud coaching is not configured in this copy. The rule-book coach explained this hand.';
  }
  if (route.mode === 'only_on_device' && device !== 'available') {
    return offline('deviceMissing', NANO_MISSING[device] + deviceOnlyTail);
  }
  // Gemini Nano timed out or was unavailable on an earlier hand of this visit: it is not asked again.
  const deviceResting = env.deviceRest?.reason() ?? null;
  if (route.mode === 'only_on_device' && deviceResting !== null) {
    return offline('deviceMissing', `${deviceResting} It is not asked again this visit${deviceOnlyTail}`);
  }

  const port = env.port;
  const cloudAllowed = route.mode !== 'only_on_device';
  const skipDevice = deviceResting !== null && route.mode === 'prefer_on_device';
  const expectsDevice = route.mode === 'only_on_device' || (route.mode === 'prefer_on_device' && device === 'available' && !skipDevice);
  const { totalMs, deviceMs } = answerDeadlines(
    { task: spec.task, deviceFirst: expectsDevice, cloudAfter: cloudAllowed, warm: env.deviceWarm?.() ?? false },
    { ...DEFAULT_TIMEOUTS, ...env.timeouts },
  );
  const endsAt = started + totalMs;
  const resting = (): Set<string> => env.cloudRest?.resting(now()) ?? new Set<string>();
  const cloudCalls = new Map<string, number>();
  const notes: string[] = [];
  let cloudRetryAvailable = false;
  let extraModel: string | null = null;
  let calls = 0;

  const usableCloudModel = (preferred: string): string | null => {
    const rested = resting();
    return rested.has(preferred) ? pickExtraCloudModel(rested) : preferred;
  };

  const firstModel = expectsDevice ? route.cloudModel : usableCloudModel(route.cloudModel);
  if (firstModel === null) {
    return offline('failed', `Every free cloud model has used its requests for now. ${spec.offlineTail}`);
  }
  let attempt: Attempt | null = {
    mode: skipDevice ? 'only_in_cloud' : route.mode,
    cloudModel: firstModel,
    place: expectsDevice ? 'on_device' : 'in_cloud',
  };
  if (skipDevice && device === 'available') notes.push(`${deviceResting} It is not asked again this visit.`);

  /** The call after a failure, or null when nothing else is worth asking in the time left. */
  const planNext = (failure: ModelFailure): { attempt: Attempt; waitMs: number } | null => {
    if (!cloudAllowed || calls >= MAX_MODEL_CALLS) return null;
    if (!failure.tryAnotherModel && failure.retrySameAfterMs === null) return null;
    const left = endsAt - now();
    const slice = minimumRetrySliceMs(totalMs);
    const inCloud = (cloudModel: string): Attempt => ({ mode: 'only_in_cloud', cloudModel, place: 'in_cloud' });
    if (failure.place === 'on_device') {
      const model = usableCloudModel(route.cloudModel);
      return model !== null && (cloudCalls.get(model) ?? 0) === 0 && left >= MIN_CALL_MS ? { attempt: inCloud(model), waitMs: 0 } : null;
    }
    if (failure.retrySameAfterMs !== null && failure.cloudModel !== extraModel) {
      const waitMs = busyRetryDelayMs((cloudCalls.get(failure.cloudModel) ?? 1) - 1, failure.retrySameAfterMs, random);
      if (waitMs !== null && now() + waitMs + slice <= endsAt) return { attempt: inCloud(failure.cloudModel), waitMs };
    }
    if (failure.tryAnotherModel && extraModel === null && left >= slice) {
      const extra = pickExtraCloudModel(new Set([...cloudCalls.keys(), ...resting()]));
      if (extra !== null) {
        extraModel = extra;
        return { attempt: inCloud(extra), waitMs: 0 };
      }
    }
    return null;
  };

  while (attempt !== null) {
    const left = endsAt - now();
    if (left < MIN_CALL_MS) break;
    const current: Attempt = attempt;
    const budget = current.place === 'on_device' ? Math.min(left, deviceMs) : left;
    // Chosen by where the call is expected to run, so a device call that the SDK sends to the cloud is still checked against what it was told.
    const words: Wording = current.place === 'on_device' && spec.device !== undefined ? spec.device : spec;
    calls += 1;
    let failure: ModelFailure;
    try {
      const reply = await withDeadline(
        (callSignal) =>
          port({
            mode: current.mode,
            cloudModel: current.cloudModel,
            systemInstruction: words.systemInstruction,
            prompt: words.prompt,
            format: spec.format,
            signal: callSignal,
          }),
        budget,
        signal,
      );
      signal?.throwIfAborted();
      if (reply.source === 'in_cloud') cloudCalls.set(current.cloudModel, (cloudCalls.get(current.cloudModel) ?? 0) + 1);
      const earlier = foldRepeatedNotes(notes).join(' ');
      // The model that really answered, as the SDK reports it, so a rejection says whose answer it was.
      const label = reply.source === 'in_cloud' ? current.cloudModel : 'Gemini Nano';
      const parsed = readReply(reply.text, {
        fields: spec.format.limits,
        integerFields: spec.format.integerFields,
        exactFields: spec.format.exactFields,
      });
      if (!parsed.ok) {
        return offline('rejected', `${earlier} ${label}'s answer was rejected: ${describeProblem(parsed.problem)}.`.trim(), {
          passed: false,
          problems: [parsed.problem],
        }, reply.source === 'in_cloud');
      }
      const content = spec.fromValues(parsed.values);
      const verification = spec.check(content, words.lines);
      const firstProblem = verification.problems[0];
      if (firstProblem !== undefined) {
        return offline('rejected', `${earlier} ${label}'s answer was rejected: ${describeProblem(firstProblem)}.`.trim(), verification, reply.source === 'in_cloud');
      }
      const model = reply.source === 'in_cloud' ? current.cloudModel : null;
      const tries = model === null ? 1 : (cloudCalls.get(model) ?? 1);
      const routeParts = [notes.length === 0 ? null : `${earlier} ${label} answered${tries > 1 ? ` on try ${String(tries)}` : ''}.`].filter(
        (part): part is string => part !== null,
      );
      const routeNote = routeParts.length === 0 ? null : routeParts.join(' ');
      return answer(content, reply.source, model, verification, routeNote);
    } catch (error) {
      if (signal?.aborted === true) throw error;
      if (error instanceof DeadlineError) {
        failure = deadlineFailure(current.place, current.cloudModel, error.ms);
      } else {
        const facts = errorFacts(error);
        failure = classifyModelError(facts, failedAttemptPlace(facts, current.mode), current.cloudModel);
      }
      logCoachWarning(`${spec.task}: ${describeFailure(failure)}`, error);
    }
    if (failure.place === 'in_cloud') {
      cloudRetryAvailable = true;
      cloudCalls.set(failure.cloudModel, (cloudCalls.get(failure.cloudModel) ?? 0) + 1);
    }
    if (failure.restMs !== null) env.cloudRest?.rest(failure.cloudModel, now() + failure.restMs);
    if (restsDevice(failure)) env.deviceRest?.rest(describeFailure(failure));
    notes.push(describeFailure(failure));
    const next = planNext(failure);
    if (next !== null && next.waitMs > 0) await wait(next.waitMs, signal);
    // Every next call goes to the cloud: stop if the network went away meanwhile.
    attempt = next !== null && env.online() ? next.attempt : null;
  }

  const cause: OfflineCause = route.mode === 'only_on_device' ? 'deviceMissing' : 'failed';
  const said = foldRepeatedNotes(notes).join(' ');
  return offline(cause, `${said === '' ? 'No time was left to ask the AI.' : said} ${spec.offlineTail}`, null, cloudRetryAvailable);
}

/** A rule-book answer made outside the model chain, for an unexpected failure around it. */
export function ruleBookAnswer<Content>(content: Content, reason: string | null): CoachAnswer<Content> {
  return {
    content,
    source: 'offline',
    model: null,
    fallbackReason: reason,
    offlineCause: reason === null ? null : 'failed',
    routeNote: null,
    cloudRetryAvailable: false,
    savedAt: null,
    latencyMs: 0,
    verification: null,
  };
}

const ROUTINE_REASON = 'A routine hand that matched the plan, so no AI was asked.';

/** Chips won or lost before the flop above which a hand is never routine (ten big blinds, an all-in). */
const ROUTINE_RESULT_CHIPS = 100;

/**
 * A hand a model cannot add to. For an imported hand that is any hand where every decision matched
 * the plan: there is no mistake to explain, and Gemini Nano's selected question would only restate
 * the plan. At the Play Table it is stricter: every decision matched the plan, all of them
 * before the flop, and little was won or lost (a fold, or a raise that took the blinds). Such a hand
 * gets the rule-book coach at once and an "Explain this hand" button; any other hand is explained by
 * a model without asking.
 */
export function isRoutineHand(facts: HandFacts): boolean {
  if (facts.mistakes !== 0) return false;
  if (facts.kind === 'imported') return true;
  return facts.decisions.every((decision) => decision.street === 'preflop') && Math.abs(facts.resultChips) < ROUTINE_RESULT_CHIPS;
}

export interface ExplainOptions {
  /**
   * For an imported hand: the player tapped to send this hand's focus context to the cloud.
   * Without it an imported hand is explained only by Gemini Nano on this device.
   */
  consented?: boolean;
  /** The player asked for this hand to be explained: a routine hand then gets a model too. */
  asked?: boolean;
  /** The player chose to resend this hand after a cloud failure. */
  retryCloud?: boolean;
}

/**
 * Explains one finished hand: Gemini Nano first, checked against the facts, the rule-book coach otherwise.
 * A table or imported hand stays on the device unless `consented`.
 */
export function explainHand(
  facts: HandFacts,
  env: CoachEnvironment,
  options: ExplainOptions = {},
  signal?: AbortSignal,
): Promise<CoachAnswer<CoachText>> {
  const initialQuestion = firstActionQuestion(facts);
  const followUpQuestions = learningQuestionChoices(facts);
  if (followUpQuestions.length === 0) return Promise.resolve(ruleBookAnswer(offlineCoachText(facts), null));
  const riverPriceBounds: RiverPricePromptBounds | null = riverPriceGenerationBounds(facts);
  const lines = questionSelectionContext(facts);
  const followUpQuestionIds = riverPriceBounds === null
    ? followUpQuestions.map((choice) => choice.id)
    : [riverPriceBounds.questionId];
  const followUpChoices = learningChoiceLines(facts);
  const deviceChoices = deviceLearningChoiceLines(facts);
  return runTask(
    {
      task: facts.kind === 'table' ? 'tableHand' : 'importedHand',
      offlineTail:
        facts.kind === 'table'
          ? 'The rule-book coach explained this hand.'
          : options.consented === true
            ? 'The rule-book coach explained this one; no cloud answer was available.'
            : 'Imported hands stay on your device, so the rule-book coach explained this one.',
      consented: options.consented === true,
      retryCloud: options.retryCloud === true,
      routine: options.asked !== true && options.consented !== true && isRoutineHand(facts),
      lines,
      systemInstruction: riverPriceBounds === null ? HAND_SYSTEM_INSTRUCTION : HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
      prompt: handPrompt(lines, initialQuestion?.id ?? '', followUpChoices, riverPriceBounds),
      device: {
        systemInstruction: riverPriceBounds === null ? DEVICE_HAND_SYSTEM_INSTRUCTION : DEVICE_HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
        prompt: deviceHandPrompt(lines, initialQuestion?.id ?? '', deviceChoices, riverPriceBounds),
        lines,
      },
      format: riverPriceBounds === null
        ? handReplyForQuestionIds(followUpQuestionIds)
        : handReplyForRiverPrice(riverPriceBounds.questionId),
      offline: offlineCoachText(facts),
      fromValues: (values) => ({
        ...offlineCoachText(facts),
        questionId: values.questionId ?? null,
        ...(riverPriceBounds === null ? {} : { betChips: Number(values.betChips) }),
      }),
      check: (content) => checkHandReply(content, facts),
    },
    env,
    signal,
  );
}

/** Turns session totals into a study plan. Sent to the cloud only with `consented`. */
export function reviewSession(
  aggregate: SessionAggregate,
  env: CoachEnvironment,
  options: { consented: boolean; retryCloud?: boolean },
  signal?: AbortSignal,
): Promise<CoachAnswer<StudyPlan>> {
  const lines = aggregateLines(aggregate);
  return runTask(
    {
      task: 'sessionReview',
      routine: false,
      offlineTail: 'The rule-book coach wrote this plan.',
      consented: options.consented,
      retryCloud: options.retryCloud === true,
      lines,
      systemInstruction: REVIEW_SYSTEM_INSTRUCTION,
      prompt: reviewPrompt(lines),
      format: REVIEW_REPLY,
      offline: offlineStudyPlan(aggregate),
      fromValues: (values) => ({
        summary: values.summary ?? '',
        steps: [values.step1 ?? '', values.step2 ?? '', values.step3 ?? ''],
      }),
      check: (plan, told) => checkPlanReply(plan, told, aggregate, Object.values(DRILL_NAME)),
    },
    env,
    signal,
  );
}
