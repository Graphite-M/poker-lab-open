import { describe, expect, it } from 'vitest';
import { AIError, AIErrorCode } from 'firebase/ai';
import { HandAnswerCache, isSavedHandAnswer, type AnswerStorage, type SavedHandAnswer } from './answerCache';
import { isRoutineHand, type CoachEnvironment, type ModelCall, type ModelPort, type ModelReply } from './coach';
import { buildHandFacts } from './facts';
import { defaultFollowUpQuestion, learningQuestionChoices } from './learning';
import { answerHand, sendSummaryPreview, type HandDraft } from './handAnswer';
import { learningChoiceLines } from './learning';
import { DEFAULT_COACH_POLICY } from './policy';
import { sampleAcesHand, sampleFoldHand, sampleTableHand } from './sampleHand';
import { offlineCoachText } from './wording';

const record = sampleTableHand();

const liveRead = {
  summary: {
    enabled: true,
    tag: 'You fold to bets',
    explanation: 'You folded to many bets after the flop, so the agents bet into you more often on the flop.',
    handsTracked: 12,
    postflopFoldPct: 40,
    preflopFoldPct: 88,
    postflopAggressionPct: 30,
  },
  tendencies: {
    heroFoldPost: 5,
    heroFaceBetPost: 8,
    heroFoldPre: 3,
    heroFaceRaisePre: 4,
    heroBetRaisePost: 2,
    heroActPost: 11,
    handsTracked: 12,
  },
};

const tableFacts = buildHandFacts(record, { kind: 'table', iterations: 200, agentRead: liveRead });
const followUpId = defaultFollowUpQuestion(tableFacts)?.id ?? '';

const reply: ModelReply = {
  source: 'in_cloud',
  text: JSON.stringify({ questionId: followUpId }),
};

/** An in-memory stand-in for the browser database, so a new cache sees what an older visit saved. */
function memoryStorage(): AnswerStorage & { rows: Map<string, unknown> } {
  const rows = new Map<string, unknown>();
  return {
    rows,
    load: (handId) => Promise.resolve(structuredClone(rows.get(handId))),
    save: (entry) => {
      rows.set(entry.handId, structuredClone(entry));
      return Promise.resolve();
    },
  };
}

function countingEnv(answer: ModelReply | Error): { environment: () => Promise<CoachEnvironment>; calls: ModelCall[] } {
  const calls: ModelCall[] = [];
  const port: ModelPort = (call) => {
    calls.push(call);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
  };
  return {
    calls,
    environment: () => Promise.resolve({ port, policy: DEFAULT_COACH_POLICY, online: () => true, deviceModel: () => 'unavailable' }),
  };
}

const atTable = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
  buildHandFacts(record, { kind: 'table', iterations: 200, agentRead: liveRead, savedRead });
const inReplay = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
  buildHandFacts(record, { kind: 'table', iterations: 200, savedRead });

describe('saved answers per hand', () => {
  it('explains at the table once, then reopens in Hand Replay with no model call and the same answer', async () => {
    const storage = memoryStorage();
    const first = countingEnv(reply);
    const table = await answerHand(
      { key: record.id, build: atTable, consented: false, asked: false },
      { answers: new HandAnswerCache(storage), environment: first.environment, now: () => 1_000 },
    );
    expect(first.calls).toHaveLength(1);
    expect(table.answer.source).toBe('in_cloud');
    expect(table.answer.savedAt).toBeNull();

    // A later visit: a new cache over the same database, and a cloud that would now fail.
    const later = countingEnv(new Error('should not be called'));
    const replay = await answerHand(
      { key: record.id, build: inReplay, consented: false, asked: false },
      { answers: new HandAnswerCache(storage), environment: later.environment },
    );
    expect(later.calls).toHaveLength(0);
    expect(replay.answer.source).toBe('in_cloud');
    expect(replay.answer.content).toEqual(table.answer.content);
    expect(replay.answer.savedAt).toBe(1_000);
  });

  it('shows the saved question selection with a body computed from the facts again, never a stored body', async () => {
    const storage = memoryStorage();
    const env = countingEnv(reply);
    await answerHand({ key: record.id, build: atTable, consented: false, asked: false }, { answers: new HandAnswerCache(storage), environment: env.environment });
    const row = storage.rows.get(record.id) as SavedHandAnswer;
    storage.rows.set(record.id, { ...row, answer: { ...row.answer, content: { ...row.answer.content, explanation: 'An old explanation.' } } });
    const reopened = await answerHand({ key: record.id, build: atTable, consented: false, asked: false }, { answers: new HandAnswerCache(storage), environment: env.environment });
    expect(env.calls).toHaveLength(1);
    expect(reopened.answer.content.explanation).toBe(offlineCoachText(atTable(row.agentRead)).explanation);
    expect(reopened.answer.content.questionId).toBe(row.answer.content.questionId);
  });

  it('asks again when the facts changed, so a saved answer never describes other numbers', async () => {
    const storage = memoryStorage();
    const cache = new HandAnswerCache(storage);
    const env = countingEnv(reply);
    await answerHand({ key: record.id, build: atTable, consented: false, asked: false }, { answers: cache, environment: env.environment });
    const row = storage.rows.get(record.id) as SavedHandAnswer;
    storage.rows.set(record.id, { ...row, factsHash: 'deadbeef' });
    await answerHand({ key: record.id, build: atTable, consented: false, asked: false }, { answers: new HandAnswerCache(storage), environment: env.environment });
    expect(env.calls).toHaveLength(2);
  });

  it('saves model answers only, never the rule-book coach', async () => {
    const storage = memoryStorage();
    const env = countingEnv(new Error('UnknownError'));
    const result = await answerHand(
      { key: record.id, build: atTable, consented: false, asked: false },
      { answers: new HandAnswerCache(storage), environment: env.environment },
    );
    expect(result.answer.source).toBe('offline');
    expect(storage.rows.size).toBe(0);
  });

  it('ignores stored rows of the wrong shape', () => {
    expect(isSavedHandAnswer({ handId: 'x', factsHash: 'y', savedAt: 1, agentRead: null, answer: { source: 'offline' } })).toBe(false);
    expect(isSavedHandAnswer(null)).toBe(false);
  });

  it('offers to send an imported hand only after Gemini Nano was missing, and keeps the hand on the device until then', async () => {
    const env = countingEnv(reply);
    const imported = { ...record, source: 'import' as const };
    const build = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
      buildHandFacts(imported, { kind: 'imported', iterations: 200, savedRead });
    const facts = build(undefined);
    const preview = sendSummaryPreview(facts);
    const kept = await answerHand({ key: imported.id, build, consented: false, asked: false }, { answers: new HandAnswerCache(null), environment: env.environment });
    expect(env.calls).toHaveLength(0);
    expect(kept.offer?.kind).toBe('sendSummary');
    const lines = kept.offer?.kind === 'sendSummary' ? kept.offer.lines.join('\n') : '';
    expect(lines).toContain(`Your cards: ${facts.cards}.`);
    expect(lines).toContain('Focus:');
    expect(lines).not.toContain('Hand type:');
    expect(lines).toContain(preview.find((line) => line.startsWith('First check ID: ')));
    for (const choice of learningChoiceLines(facts)) expect(lines).toContain(choice);
    expect(lines).not.toContain('VegasViktor');
    expect(lines).not.toContain(imported.id);

    const sent = await answerHand({ key: imported.id, build, consented: true, asked: false }, { answers: new HandAnswerCache(null), environment: env.environment });
    expect(env.calls.map((call) => call.mode)).toEqual(['only_in_cloud']);
    const actualPrompt = `${env.calls[0]?.systemInstruction ?? ''}\n${env.calls[0]?.prompt ?? ''}`;
    for (const disclosed of sendSummaryPreview(facts)) {
      if (!disclosed.startsWith('First check ID: ')) expect(actualPrompt).toContain(disclosed);
      else expect(actualPrompt).toContain(disclosed.slice('First check ID: '.length));
    }
    expect(actualPrompt).not.toContain(imported.id);
    expect(actualPrompt).not.toContain('VegasViktor');
    expect(sent.offer).toBeNull();
  });
});

describe('asking a model only when it adds something', () => {
  const foldHand = sampleFoldHand();
  const buildFold = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
    buildHandFacts(foldHand, { kind: 'table', iterations: 200, savedRead });

  it('calls no model after a fold before the flop that matched the plan, and offers to explain it', async () => {
    const facts = buildFold(undefined);
    expect(facts.mistakes).toBe(0);
    expect(isRoutineHand(facts)).toBe(true);
    const env = countingEnv(reply);
    const result = await answerHand(
      { key: foldHand.id, build: buildFold, consented: false, asked: false },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls).toHaveLength(0);
    expect(result.answer.source).toBe('offline');
    expect(result.answer.fallbackReason).toBe('A routine hand that matched the plan, so no AI was asked.');
    expect(result.offer).toEqual({ kind: 'explain' });
  });

  it('asks a model for the same hand when the player taps "Explain this hand"', async () => {
    const env = countingEnv(new Error('UnknownError'));
    await answerHand(
      { key: foldHand.id, build: buildFold, consented: false, asked: true },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls.length).toBeGreaterThan(0);
  });

  it('explains a hand with a mistake without being asked', async () => {
    expect(isRoutineHand(tableFacts)).toBe(false);
    const env = countingEnv(reply);
    await answerHand(
      { key: record.id, build: atTable, consented: false, asked: false },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls).toHaveLength(1);
  });

  it('never calls routine a hand with a decision after the flop or a big result', () => {
    const base = buildFold(undefined);
    const flopDecision = { ...base.decisions[0], street: 'flop' as const } as (typeof base.decisions)[number];
    expect(isRoutineHand({ ...base, decisions: [flopDecision] })).toBe(false);
    expect(isRoutineHand({ ...base, resultChips: 150 })).toBe(false);
  });
});

describe('a simple hand without a call price', () => {
  const imported = { ...sampleAcesHand(), source: 'import' as const };
  const buildOneAction = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) => {
    const facts = buildHandFacts(imported, { kind: 'imported', iterations: 200, savedRead });
    const lastDecision = facts.decisions.at(-1);
    if (lastDecision === undefined) throw new Error('The synthetic hand must have a decision.');
    return { ...facts, decisions: [lastDecision], mistakes: lastDecision.matched ? 0 : 1 };
  };

  it('offers the focused opponent-range question after explicit cloud consent', async () => {
    const facts = buildOneAction(undefined);
    expect(facts.decisions).toHaveLength(1);
    expect(facts.decisions[0]?.street).toBe('flop');
    expect(learningQuestionChoices(facts).map((choice) => choice.kind)).toEqual(['oddsBasis']);
    const selectedId = defaultFollowUpQuestion(facts)?.id;
    expect(selectedId).toBeDefined();

    const storage = memoryStorage();
    const env = countingEnv({ source: 'in_cloud', text: JSON.stringify({ questionId: selectedId }) });
    const result = await answerHand(
      { key: imported.id, build: buildOneAction, consented: true, asked: true },
      { answers: new HandAnswerCache(storage), environment: env.environment },
    );

    expect(env.calls).toHaveLength(1);
    expect(env.calls[0]?.mode).toBe('only_in_cloud');
    expect(result.answer.source).toBe('in_cloud');
    expect(result.answer.content.questionId).toBe(selectedId);
    expect(result.firstCheck).not.toBeNull();
    expect(result.followUp?.kind).toBe('oddsBasis');
    expect(result.offer).toBeNull();
    expect(storage.rows.size).toBe(1);
  });
});

describe('an imported hand where every decision matched the plan', () => {
  const foldHand = sampleFoldHand();
  const buildImported = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) => {
    const base = buildHandFacts(foldHand, { kind: 'imported', iterations: 200, savedRead });
    const flopDecision = { ...base.decisions[0], street: 'flop' as const } as (typeof base.decisions)[number];
    return { ...base, decisions: [flopDecision], resultChips: -150 };
  };

  it('is routine even with a decision after the flop and a big result, which is not so at the Play Table', () => {
    const facts = buildImported(undefined);
    expect(facts.mistakes).toBe(0);
    expect(isRoutineHand(facts)).toBe(true);
    expect(isRoutineHand({ ...facts, kind: 'table' })).toBe(false);
  });

  it('is not routine when a decision differed from the plan', () => {
    const base = buildHandFacts(record, { kind: 'imported', iterations: 200 });
    expect(base.mistakes).toBeGreaterThan(0);
    expect(isRoutineHand(base)).toBe(false);
  });

  it('asks no model when opened and offers to explain it', async () => {
    const env = countingEnv(reply);
    const result = await answerHand(
      { key: foldHand.id, build: buildImported, consented: false, asked: false },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls).toHaveLength(0);
    expect(result.answer.offlineCause).toBe('routine');
    expect(result.offer).toEqual({ kind: 'explain' });
  });

  it('after the tap goes on to Gemini Nano only, and offers the cloud summary when Nano is missing', async () => {
    const env = countingEnv(reply);
    const result = await answerHand(
      { key: foldHand.id, build: buildImported, consented: false, asked: true },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls).toHaveLength(0);
    expect(result.answer.offlineCause).toBe('deviceMissing');
    expect(result.offer?.kind).toBe('sendSummary');
  });
});

describe('an imported hand whose Gemini Nano selection was rejected', () => {
  const foldHand = sampleFoldHand();
  const buildImported = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
    buildHandFacts(foldHand, { kind: 'imported', iterations: 200, savedRead });
  const rejected: ModelReply = { source: 'on_device', text: JSON.stringify({ questionId: 'decision-99-action' }) };
  const nanoEnvironment = (answer: ModelReply): { environment: () => Promise<CoachEnvironment>; calls: ModelCall[] } => {
    const calls: ModelCall[] = [];
    const port: ModelPort = (call) => {
      calls.push(call);
      return Promise.resolve(answer);
    };
    return { calls, environment: () => Promise.resolve({ port, policy: DEFAULT_COACH_POLICY, online: () => true, deviceModel: () => 'available' }) };
  };

  it('offers to send only the focus context to the cloud when Gemini Nano is missing', async () => {
    const env = nanoEnvironment(rejected);
    const result = await answerHand(
      { key: foldHand.id, build: buildImported, consented: false, asked: true },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls).toHaveLength(1);
    expect(env.calls[0]?.mode).toBe('only_on_device');
    expect(result.answer.offlineCause).toBe('rejected');
    expect(result.offer?.kind).toBe('sendSummary');
  });

  it('offers a fresh hand-details choice after the cloud refuses the sent summary', async () => {
    const env = nanoEnvironment({ source: 'in_cloud', text: rejected.text });
    const result = await answerHand(
      { key: foldHand.id, build: buildImported, consented: true, asked: true },
      { answers: new HandAnswerCache(null), environment: env.environment },
    );
    expect(env.calls[0]?.mode).toBe('only_in_cloud');
    expect(result.answer.offlineCause).toBe('rejected');
    expect(result.answer.cloudRetryAvailable).toBe(true);
    expect(result.offer?.kind).toBe('retryCloud');
  });
});

describe('while a model is asked', () => {
  it('hands the rule-book explanation to the screen before the model call, so the card never waits empty', async () => {
    const drafts: HandDraft[] = [];
    let callsWhenDrafted = -1;
    const env = countingEnv(reply);
    const result = await answerHand(
      { key: record.id, build: atTable, consented: false, asked: false },
      {
        answers: new HandAnswerCache(null),
        environment: env.environment,
        onDraft: (draft) => {
          drafts.push(draft);
          callsWhenDrafted = env.calls.length;
        },
      },
    );
    expect(callsWhenDrafted).toBe(0);
    expect(drafts).toHaveLength(1);
    expect(drafts[0]?.text).toEqual(offlineCoachText(atTable(undefined)));
    expect(drafts[0]?.focus).toEqual(result.focus);
    expect(result.answer.source).toBe('in_cloud');
  });

  it('gives no draft when a saved answer is shown at once', async () => {
    const storage = memoryStorage();
    const env = countingEnv(reply);
    await answerHand({ key: record.id, build: atTable, consented: false, asked: false }, { answers: new HandAnswerCache(storage), environment: env.environment });
    const drafts: HandDraft[] = [];
    await answerHand(
      { key: record.id, build: inReplay, consented: false, asked: false },
      { answers: new HandAnswerCache(storage), environment: env.environment, onDraft: (draft) => drafts.push(draft) },
    );
    expect(drafts).toEqual([]);
  });
});

describe('explicit cloud retry after a refused request', () => {
  it('shows a fresh send choice and repeats the same imported-hand focus only after that choice', async () => {
    const imported = { ...record, source: 'import' as const };
    const build = (savedRead: Parameters<typeof buildHandFacts>[1]['savedRead']) =>
      buildHandFacts(imported, { kind: 'imported', iterations: 200, savedRead });
    const facts = build(undefined);
    const calls: ModelCall[] = [];
    const steps: (ModelReply | Error)[] = [
      new AIError(AIErrorCode.FETCH_ERROR, 'App attestation failed.', { status: 403, statusText: '', errorDetails: [] }),
      reply,
    ];
    const port: ModelPort = (call) => {
      calls.push(call);
      const next = steps.shift();
      if (next === undefined) return Promise.reject(new Error('unexpected generation'));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
    };
    const environment = () => Promise.resolve({ port, policy: DEFAULT_COACH_POLICY, online: () => true });
    const answers = new HandAnswerCache(null);
    const input = { key: imported.id, build, consented: true, asked: false };

    const refused = await answerHand(input, { answers, environment });
    expect(calls).toHaveLength(1);
    expect(refused.answer.cloudRetryAvailable).toBe(true);
    expect(refused.offer?.kind).toBe('retryCloud');

    const accepted = await answerHand({ ...input, asked: true, retryCloud: true }, { answers, environment });
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.mode)).toEqual(['only_in_cloud', 'only_in_cloud']);
    expect(calls[0]?.prompt).toBe(calls[1]?.prompt);
    expect(accepted.answer.source).toBe('in_cloud');
    expect(accepted.offer).toBeNull();
    for (const line of sendSummaryPreview(facts)) {
      if (!line.startsWith('First check ID: ')) expect(calls[1]?.prompt).toContain(line);
    }
  });
});
