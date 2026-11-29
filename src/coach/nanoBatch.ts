import { formatCard } from '../core/cards';
import type { HandRecord } from '../game/record';
import { readHandFile } from '../analysis/importHands';
import { syntheticDemoHistory } from '../analysis/demoHistory';
import type { VerificationProblem } from './verifier';
import type { LearningQuestionKind, LearningQuestionView } from './learning';
import type { RiverPriceScenario } from './riverPrice';

export interface NanoBatchCase {
  id: string;
  label: string;
  cards: string;
  sourceHandNumber: string;
  record: HandRecord;
}

/** A batch can run after automatic warm-up, without requiring the optional Warm up button. */
export function canRunNanoBatch(input: { running: boolean; completed: boolean; warmupStatus: string }): boolean {
  return !input.running && !input.completed && input.warmupStatus !== 'warming' && input.warmupStatus !== 'waitingForTap';
}

const FROZEN_CASES = [
  { id: 'jack-four', label: 'Jack-four', cards: 'J♣ 4♦' },
  { id: 'king-eight', label: 'King-eight', cards: 'K♣ 8♥' },
  { id: 'queen-four', label: 'Queen-four', cards: 'Q♦ 4♣' },
  { id: 'jack-three', label: 'Jack-three', cards: 'J♥ 3♠' },
  { id: 'queen-five', label: 'Queen-five', cards: 'Q♥ 5♥' },
] as const;

const SUIT_MARK: Readonly<Record<string, string>> = { s: '♠', h: '♥', d: '♦', c: '♣' };

function displayCards(cards: readonly number[]): string {
  return cards.map((card) => {
    const compact = formatCard(card);
    return `${compact[0] ?? ''}${SUIT_MARK[compact[1] ?? ''] ?? ''}`;
  }).join(' ');
}

/** Rebuilds the same five synthetic hands from the product's demo source in a fixed order. */
export function fixedSyntheticNanoBatch(): NanoBatchCase[] {
  const imported = readHandFile(syntheticDemoHistory());
  if (imported.kind !== 'pokerstars') throw new Error('The synthetic demo history could not be read.');

  return FROZEN_CASES.map((expected) => {
    const record = imported.records.find((candidate) => displayCards(candidate.heroCards) === expected.cards);
    if (record === undefined || record.source !== 'import' || !record.id.startsWith('demo-')) {
      throw new Error(`${expected.label} is missing from the synthetic demo history.`);
    }
    const sourceHandNumber = record.id.startsWith('demo-') ? record.id.slice('demo-'.length) : '';
    return { ...expected, sourceHandNumber, record };
  });
}

export type NanoBatchOutcome =
  | 'accepted'
  | 'rejected'
  | 'timeout'
  | 'skipped_after_device_rest'
  | 'unavailable'
  | 'not_configured'
  | 'disabled'
  | 'failed'
  | 'unexpected_cloud';

export interface NanoBatchModelCall {
  mode: string;
  cloudModel: string;
  startedAt: string;
  latencyMs: number | null;
  aborted: boolean;
  returnedAfterAbort: boolean;
  source: 'on_device' | 'in_cloud' | null;
  rawText: string | null;
  errorName: string | null;
  error: string | null;
}

export interface NanoBatchQuestion {
  id: string;
  kind: LearningQuestionKind;
  step: number;
  context: string;
  prompt: string;
  options: readonly { value: string; label: string }[];
  answer: string;
  explanation: string;
  riverPriceResult?: NonNullable<LearningQuestionView['riverPriceResult']>;
}

export interface NanoBatchRow {
  caseId: string;
  label: string;
  sourceHandNumber: string;
  handId: string;
  heroCards: string;
  deviceState: string;
  deviceStateAfter: string;
  outcome: NanoBatchOutcome;
  attempted: boolean;
  answerLatencyMs: number;
  calls: NanoBatchModelCall[];
  verification: { passed: boolean; problems: readonly VerificationProblem[] } | null;
  /** The local scenario facts needed to independently check a synthetic river-price proposal. */
  riverPriceScenario: { step: number; exercise: RiverPriceScenario } | null;
  offlineCause: string | null;
  fallbackReason: string | null;
  shown: { source: string; headline: string; explanation: string; tip: string; questionId: string | null };
  modelQuestionId: string | null;
  selectedQuestion: NanoBatchQuestion | null;
  deterministicDefaultQuestion: NanoBatchQuestion | null;
  modelChangedQuestionId: boolean | null;
}

export interface NanoBatchReport {
  schemaVersion: 1;
  product: 'Poker Lab';
  startedAt: string;
  finishedAt: string;
  browser: string;
  pageUrl: string;
  moduleUrl: string;
  scriptAssets: string[];
  handFacts: { builder: 'buildHandFacts default settings'; equityIterations: 2000 };
  privacy: {
    input: 'fixed synthetic demo hands only';
    inferenceMode: 'ONLY_ON_DEVICE';
    cloudConsent: false;
    persistentAnswerCache: false;
    userProgressWrites: false;
  };
  warmup: {
    automaticAttempted: boolean;
    automaticStartedAt: string | null;
    automaticLatencyMs: number | null;
    manualClicked: boolean;
    manualClicks: number;
    manualStartedAt: string | null;
    manualLatencyMs: number | null;
    state: string;
    deviceStateBefore: string;
    deviceStateAfter: string;
    reason: string | null;
  };
  summary: {
    totalCases: number;
    accepted: number;
    rejected: number;
    timeout: number;
    skippedAfterDeviceRest: number;
    unavailable: number;
    notConfigured: number;
    disabled: number;
    failed: number;
    unexpectedCloud: number;
    generatedOnDevice: number;
    generatedInCloud: number;
    ruleBookResponses: number;
    modelQuestionChangedFromDefault: number;
  };
  rows: NanoBatchRow[];
}

export function questionFromRawText(text: string | null): string | null {
  if (text === null) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const id = Reflect.get(parsed, 'questionId');
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export function toBatchQuestion(question: LearningQuestionView | null): NanoBatchQuestion | null {
  return question === null ? null : {
    id: question.id,
    kind: question.kind,
    step: question.step,
    context: question.context,
    prompt: question.prompt,
    options: question.options.map(({ value, label }) => ({ value, label })),
    answer: question.answer,
    explanation: question.explanation,
    ...(question.riverPriceResult === undefined ? {} : { riverPriceResult: { ...question.riverPriceResult } }),
  };
}

export function classifyNanoBatchOutcome(input: {
  callCount: number;
  modelSource: string | null;
  answerSource: string;
  offlineCause: string | null;
  fallbackReason: string | null;
  verificationPassed: boolean | null;
  deviceState: string;
  modelAborted?: boolean;
}): NanoBatchOutcome {
  if (input.modelSource === 'in_cloud' || input.answerSource === 'in_cloud') return 'unexpected_cloud';
  if (input.callCount === 0) {
    if (input.fallbackReason?.includes('not asked again this visit') === true) return 'skipped_after_device_rest';
    if (input.offlineCause === 'disabled') return 'disabled';
    if (input.offlineCause === 'notConfigured' || input.offlineCause === 'needsConsent') return 'not_configured';
    if (/not set up|could not load/i.test(input.fallbackReason ?? '')) return 'not_configured';
    if (input.offlineCause === 'deviceMissing' || input.deviceState !== 'available') return 'unavailable';
    return 'failed';
  }
  if (input.verificationPassed === false || input.offlineCause === 'rejected') return 'rejected';
  if (input.modelAborted === true) return 'timeout';
  if (/timed out|timeout|deadline|no answer within|did not answer|took too long/i.test(input.fallbackReason ?? '')) return 'timeout';
  if (/unavailable|not available/i.test(input.fallbackReason ?? '')) return 'unavailable';
  if (input.answerSource === 'on_device' && input.verificationPassed === true) return 'accepted';
  return 'failed';
}
