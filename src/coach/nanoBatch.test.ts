import { describe, expect, it } from 'vitest';
import {
  canRunNanoBatch,
  classifyNanoBatchOutcome,
  fixedSyntheticNanoBatch,
  questionFromRawText,
  toBatchQuestion,
} from './nanoBatch';

describe('fixed synthetic Nano batch', () => {
  it('uses the five official demo hands in the measured order', () => {
    const cases = fixedSyntheticNanoBatch();

    expect(cases.map(({ id, label, cards, sourceHandNumber }) => ({ id, label, cards, sourceHandNumber }))).toEqual([
      { id: 'jack-four', label: 'Jack-four', cards: 'J♣ 4♦', sourceHandNumber: '2611200003' },
      { id: 'king-eight', label: 'King-eight', cards: 'K♣ 8♥', sourceHandNumber: '2611200017' },
      { id: 'queen-four', label: 'Queen-four', cards: 'Q♦ 4♣', sourceHandNumber: '2611200012' },
      { id: 'jack-three', label: 'Jack-three', cards: 'J♥ 3♠', sourceHandNumber: '2611200010' },
      { id: 'queen-five', label: 'Queen-five', cards: 'Q♥ 5♥', sourceHandNumber: '2611200002' },
    ]);
    expect(cases.every(({ record }) => record.source === 'import' && record.id.startsWith('demo-'))).toBe(true);
  });

  it('reads only a question ID from an actual JSON model reply', () => {
    expect(questionFromRawText('{"questionId":"decision-2-reason"}')).toBe('decision-2-reason');
    expect(questionFromRawText('{"questionId":4}')).toBeNull();
    expect(questionFromRawText('not JSON')).toBeNull();
    expect(questionFromRawText(null)).toBeNull();
  });

  it('keeps the full deterministic lesson for a direct comparison', () => {
    expect(toBatchQuestion({
      id: 'decision-2-reason',
      kind: 'reason',
      step: 2,
      context: 'on the turn; your cards J♣ 4♦; a pair of fours.',
      prompt: 'Which rule detail determines the plan here?',
      options: [{ value: 'chart', label: 'The starting-hand chart' }],
      answer: 'chart',
      explanation: 'The chart sets the plan for this spot.',
    })).toEqual({
      id: 'decision-2-reason',
      kind: 'reason',
      step: 2,
      context: 'on the turn; your cards J♣ 4♦; a pair of fours.',
      prompt: 'Which rule detail determines the plan here?',
      options: [{ value: 'chart', label: 'The starting-hand chart' }],
      answer: 'chart',
      explanation: 'The chart sets the plan for this spot.',
    });
    expect(toBatchQuestion(null)).toBeNull();
  });

  it('retains accepted river-price metadata in the private batch export', () => {
    expect(toBatchQuestion({
      id: 'decision-4-riverPrice',
      kind: 'riverPrice',
      step: 4,
      context: 'A synthetic heads-up river spot.',
      prompt: 'At a 32-chip river bet, which earns more against the fixed range?',
      options: [{ value: 'call', label: 'Call' }, { value: 'fold', label: 'Fold' }],
      answer: 'call',
      explanation: 'Calling is worth 14.4 chips versus folding.',
      riverPriceResult: {
        requestedBetChips: 32,
        acceptedBetChips: 32,
        priceSource: 'requested',
        callValueChips: 14.4,
        correctAction: 'call',
      },
    })).toMatchObject({
      id: 'decision-4-riverPrice',
      prompt: 'At a 32-chip river bet, which earns more against the fixed range?',
      riverPriceResult: {
        requestedBetChips: 32,
        acceptedBetChips: 32,
        priceSource: 'requested',
        callValueChips: 14.4,
        correctAction: 'call',
      },
    });
  });
});

describe('Nano batch run control', () => {
  it('does not require the optional manual warm-up click', () => {
    expect(canRunNanoBatch({ running: false, completed: false, warmupStatus: 'idle' })).toBe(true);
    expect(canRunNanoBatch({ running: false, completed: false, warmupStatus: 'warm' })).toBe(true);
    expect(canRunNanoBatch({ running: false, completed: false, warmupStatus: 'warming' })).toBe(false);
    expect(canRunNanoBatch({ running: false, completed: false, warmupStatus: 'waitingForTap' })).toBe(false);
    expect(canRunNanoBatch({ running: true, completed: false, warmupStatus: 'idle' })).toBe(false);
    expect(canRunNanoBatch({ running: false, completed: true, warmupStatus: 'idle' })).toBe(false);
  });
});

describe('Nano batch outcome labels', () => {
  const base = {
    callCount: 1,
    modelSource: 'on_device',
    answerSource: 'on_device',
    offlineCause: null,
    fallbackReason: null,
    verificationPassed: true,
    deviceState: 'available',
  };

  it('distinguishes accepted, rejected, timeout and actual cloud provenance', () => {
    expect(classifyNanoBatchOutcome(base)).toBe('accepted');
    expect(classifyNanoBatchOutcome({ ...base, answerSource: 'offline', offlineCause: 'rejected', verificationPassed: false })).toBe('rejected');
    expect(classifyNanoBatchOutcome({ ...base, answerSource: 'offline', offlineCause: 'deviceMissing', fallbackReason: 'No answer within 20 s.' })).toBe('timeout');
    expect(classifyNanoBatchOutcome({ ...base, answerSource: 'offline', offlineCause: 'deviceMissing', fallbackReason: 'The model request was aborted.', modelAborted: true })).toBe('timeout');
    expect(classifyNanoBatchOutcome({ ...base, modelSource: 'in_cloud' })).toBe('unexpected_cloud');
  });

  it('distinguishes skipped, unavailable, unconfigured and disabled cases without a model call', () => {
    expect(classifyNanoBatchOutcome({ ...base, callCount: 0, answerSource: 'offline', offlineCause: 'deviceMissing', fallbackReason: 'It is not asked again this visit', deviceState: 'available' })).toBe('skipped_after_device_rest');
    expect(classifyNanoBatchOutcome({ ...base, callCount: 0, answerSource: 'offline', offlineCause: 'deviceMissing', fallbackReason: 'No Gemini Nano is available', deviceState: 'unavailable' })).toBe('unavailable');
    expect(classifyNanoBatchOutcome({ ...base, callCount: 0, answerSource: 'offline', offlineCause: 'failed', fallbackReason: 'Firebase AI Logic is not set up in this build', deviceState: 'available' })).toBe('not_configured');
    expect(classifyNanoBatchOutcome({ ...base, callCount: 0, answerSource: 'offline', offlineCause: 'disabled', fallbackReason: 'Disabled', deviceState: 'available' })).toBe('disabled');
  });
});
