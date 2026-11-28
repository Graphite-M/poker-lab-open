import { answerDeadlines, DEFAULT_TIMEOUTS, explainHand, sourceLabel, type CoachEnvironment, type DeviceModelState } from './coach';
import type { HandFacts } from './facts';
import { DEVICE_HAND_SYSTEM_INSTRUCTION, HAND_SYSTEM_INSTRUCTION, deviceHandPrompt, handPrompt, handReplyForQuestionIds } from './prompts';
import type { WarmupView } from './warmup';
import { deviceLearningChoiceLines, firstActionQuestion, learningChoiceLines, learningQuestionChoices, questionSelectionContext } from './learning';

/**
 * Measures device availability, warm-up and two consecutive hand explanations.
 * Each device-only response has up to 25 seconds. The report also checks
 * whether that response fits the usual Play Table deadline.
 */

export interface NanoTimingRow {
  name: string;
  ok: boolean;
  detail: string;
}

export interface NanoTimingDeps {
  /** Chrome's Gemini Nano state, read with the options the app uses. */
  availability: () => Promise<DeviceModelState>;
  /** Runs the app's warm-up and resolves with where it ended. */
  warm: () => Promise<WarmupView>;
  /** The coach environment the app would use for the next hand. */
  environment: () => Promise<CoachEnvironment>;
  now: () => number;
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

const NOT_AVAILABLE: Record<Exclude<DeviceModelState, 'available'>, string> = {
  downloadable: 'downloadable: click Download Gemini Nano in the app first, then run this again',
  downloading: 'still downloading: wait for chrome://on-device-internals to show it ready, then run this again',
  unavailable: 'unavailable in this Chrome profile',
  unsupported: 'this browser has no Prompt API',
};

function warmupDetail(view: WarmupView, elapsedMs: number): string {
  switch (view.status) {
    case 'warm':
      return view.ms === null ? `already warm from an earlier answer (${seconds(elapsedMs)})` : seconds(view.ms);
    case 'failed':
      return `${view.reason} (the raw error is in the coach log below)`;
    case 'waitingForTap':
      return 'Chrome asked for a tap first: click the button again';
    case 'idle':
    case 'warming':
      return `not warmed (${view.status})`;
  }
}

/** Characters Gemini Nano reads for this hand (system prompt and prompt), against the cloud's wording with its schema. */
export function promptSizes(facts: HandFacts): { device: number; cloud: number } {
  const firstQuestionId = firstActionQuestion(facts)?.id ?? '';
  const reply = handReplyForQuestionIds(learningQuestionChoices(facts).map((choice) => choice.id));
  const lines = questionSelectionContext(facts);
  const choices = learningChoiceLines(facts);
  const deviceChoices = deviceLearningChoiceLines(facts);
  return {
    device: DEVICE_HAND_SYSTEM_INSTRUCTION.length + deviceHandPrompt(lines, firstQuestionId, deviceChoices).length,
    cloud: HAND_SYSTEM_INSTRUCTION.length + handPrompt(lines, firstQuestionId, choices).length + JSON.stringify(reply.cloudSchema).length,
  };
}

export async function runNanoTiming(deps: NanoTimingDeps, facts: HandFacts): Promise<NanoTimingRow[]> {
  const rows: NanoTimingRow[] = [];
  const state = await deps.availability();
  if (state !== 'available') {
    rows.push({ name: 'Gemini Nano in this Chrome', ok: false, detail: NOT_AVAILABLE[state] });
    return rows;
  }
  rows.push({ name: 'Gemini Nano in this Chrome', ok: true, detail: 'available' });

  const warmStarted = deps.now();
  const warmup = await deps.warm();
  rows.push({ name: 'Warm-up (session, model load, one token)', ok: warmup.status === 'warm', detail: warmupDetail(warmup, deps.now() - warmStarted) });

  const env = await deps.environment();
  const limit = answerDeadlines(
    { task: 'tableHand', deviceFirst: true, cloudAfter: true, warm: env.deviceWarm?.() ?? false },
    { ...DEFAULT_TIMEOUTS, ...env.timeouts },
  ).deviceMs;
  const onDeviceOnly: CoachEnvironment = { ...env, policy: { ...env.policy, enabled: true, tableHandMode: 'only_on_device' } };
  const latencies: number[] = [];
  for (const name of ['First answer', 'Second answer']) {
    const answer = await explainHand(facts, onDeviceOnly, { asked: true });
    const onDevice = answer.source === 'on_device';
    if (onDevice) latencies.push(answer.latencyMs);
    const fits = answer.latencyMs <= limit ? `within the ${seconds(limit)} a Play Table hand gives Gemini Nano` : `over the ${seconds(limit)} a Play Table hand gives Gemini Nano`;
    const why = answer.fallbackReason === null ? '' : `; ${answer.fallbackReason}`;
    rows.push({ name, ok: onDevice && answer.latencyMs <= limit, detail: `${seconds(answer.latencyMs)}, ${sourceLabel(answer)}, ${fits}${why}` });
  }
  const [first, second] = latencies;
  if (first !== undefined && second !== undefined) {
    const covered = first <= second * 1.5 + 1_000;
    rows.push({
      name: 'First against second answer',
      ok: covered,
      detail: covered
        ? `${seconds(first)} and ${seconds(second)}: the first hand did not pay a cold start`
        : `${seconds(first)} and ${seconds(second)}: the first answer was much slower, so the warm-up did not cover the whole cold start`,
    });
  }
  const sizes = promptSizes(facts);
  rows.push({ name: 'Prompt size', ok: true, detail: `${String(sizes.device)} characters for Gemini Nano, ${String(sizes.cloud)} for the cloud (schema included)` });
  return rows;
}
