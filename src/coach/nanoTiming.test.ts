import { describe, expect, it } from 'vitest';
import type { CoachEnvironment, DeviceModelState, ModelCall, ModelPort } from './coach';
import { buildHandFacts } from './facts';
import { defaultFollowUpQuestion } from './learning';
import { runNanoTiming, type NanoTimingDeps } from './nanoTiming';
import { DEFAULT_COACH_POLICY } from './policy';
import { DEVICE_HAND_SYSTEM_INSTRUCTION } from './prompts';
import { sampleTableHand } from './sampleHand';
import type { WarmupView } from './warmup';

const facts = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 400 });

const reply = JSON.stringify({ questionId: defaultFollowUpQuestion(facts)?.id ?? '' });

/** A fake Chrome on a fake clock: each Gemini Nano answer takes the next of `answerMs`. */
function harness(options: { state: DeviceModelState; warmup: WarmupView; warm: boolean; answerMs: number[] }) {
  let clock = 0;
  const calls: ModelCall[] = [];
  let warmups = 0;
  const port: ModelPort = (call) => {
    calls.push(call);
    clock += options.answerMs[calls.length - 1] ?? 0;
    return Promise.resolve({ source: 'on_device', text: reply });
  };
  const env: CoachEnvironment = {
    port,
    // The coach's own Remote Config routes table hands Nano-first; the timing forces Gemini Nano only.
    policy: { ...DEFAULT_COACH_POLICY, tableHandMode: 'prefer_on_device' },
    online: () => true,
    deviceModel: () => options.state,
    deviceWarm: () => options.warm,
    now: () => clock,
  };
  const deps: NanoTimingDeps = {
    availability: () => Promise.resolve(options.state),
    warm: () => {
      warmups += 1;
      clock += options.warmup.status === 'warm' && options.warmup.ms !== null ? options.warmup.ms : 0;
      return Promise.resolve(options.warmup);
    },
    environment: () => Promise.resolve(env),
    now: () => clock,
  };
  return { deps, calls, warmups: () => warmups };
}

describe('the Gemini Nano timing page', () => {
  it('prints the warm-up time and both answer times, with Gemini Nano only and its shorter wording', async () => {
    const { deps, calls } = harness({ state: 'available', warmup: { status: 'warm', ms: 6_400 }, warm: true, answerMs: [3_100, 2_700] });
    const rows = await runNanoTiming(deps, facts);
    expect(rows.map((row) => [row.name, row.ok])).toEqual([
      ['Gemini Nano in this Chrome', true],
      ['Warm-up (session, model load, one token)', true],
      ['First answer', true],
      ['Second answer', true],
      ['First against second answer', true],
      ['Prompt size', true],
    ]);
    expect(rows[1]?.detail).toBe('6.4 s');
    expect(rows[2]?.detail).toBe('3.1 s, Gemini Nano · kept on this device, within the 12.0 s a Play Table hand gives Gemini Nano');
    expect(rows[3]?.detail).toBe('2.7 s, Gemini Nano · kept on this device, within the 12.0 s a Play Table hand gives Gemini Nano');
    expect(calls.map((call) => call.mode)).toEqual(['only_on_device', 'only_on_device']);
    expect(calls.every((call) => call.systemInstruction === DEVICE_HAND_SYSTEM_INSTRUCTION)).toBe(true);
  });

  it('says when the first answer still paid a cold start, and measures it against the first-call limit', async () => {
    const { deps } = harness({ state: 'available', warmup: { status: 'failed', reason: 'Gemini Nano did not start' }, warm: false, answerMs: [14_000, 3_000] });
    const rows = await runNanoTiming(deps, facts);
    expect(rows[1]).toEqual({
      name: 'Warm-up (session, model load, one token)',
      ok: false,
      detail: 'Gemini Nano did not start (the raw error is in the coach log below)',
    });
    expect(rows[2]?.detail).toBe('14.0 s, Gemini Nano · kept on this device, within the 20.0 s a Play Table hand gives Gemini Nano');
    expect(rows[4]).toMatchObject({ name: 'First against second answer', ok: false });
    expect(rows[4]?.detail).toContain('the warm-up did not cover the whole cold start');
  });

  it('flags an answer slower than the limit a Play Table hand allows', async () => {
    const { deps } = harness({ state: 'available', warmup: { status: 'warm', ms: 5_000 }, warm: true, answerMs: [13_000, 12_500] });
    const rows = await runNanoTiming(deps, facts);
    expect(rows[2]).toMatchObject({ name: 'First answer', ok: false });
    expect(rows[2]?.detail).toContain('over the 12.0 s a Play Table hand gives Gemini Nano');
  });

  it('stops at Chrome\'s report when Gemini Nano is not ready, without warming or asking', async () => {
    const { deps, calls, warmups } = harness({ state: 'downloadable', warmup: { status: 'idle' }, warm: false, answerMs: [] });
    const rows = await runNanoTiming(deps, facts);
    expect(rows).toEqual([
      { name: 'Gemini Nano in this Chrome', ok: false, detail: 'downloadable: click Download Gemini Nano in the app first, then run this again' },
    ]);
    expect(warmups()).toBe(0);
    expect(calls).toHaveLength(0);
  });
});
