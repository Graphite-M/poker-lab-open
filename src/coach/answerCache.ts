import type { CoachAnswer } from './coach';
import { seedFrom, type AgentReadFact, type HandFacts } from './facts';
import {
  DEVICE_HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
  DEVICE_HAND_SYSTEM_INSTRUCTION,
  HAND_PROMPT_VERSION,
  HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
  HAND_SYSTEM_INSTRUCTION,
  deviceHandPrompt,
  handPrompt,
} from './prompts';
import { checkHandReply } from './replyChecks';
import type { VerificationResult } from './verifier';
import type { CoachText } from './wording';
import { deviceLearningChoiceLines, firstActionQuestion, learningChoiceLines, questionSelectionContext, riverPriceGenerationBounds } from './learning';

/**
 * Model answers saved per hand, so reopening a hand (coming back to Play Table, or opening it in
 * Hand Replay) shows the same checked answer instead of asking a model again, and never flips to the
 * rule-book coach because the cloud happens to be busy the second time.
 *
 * Key: the hand's id plus a hash of exactly what the models are told (prompt version, and the system
 * instruction and prompt of both the cloud's and Gemini Nano's wording). An answer is reused only when that hash still matches and the answer
 * passes the verifier again against the current facts. Only real model answers are saved, and they
 * are saved in this browser's own database: an imported hand's answer never leaves the device.
 */

export interface SavedHandAnswer {
  handId: string;
  factsHash: string;
  savedAt: number;
  /** The agents' read the facts were built with, so the same facts can be rebuilt later. */
  agentRead: AgentReadFact | null;
  answer: CoachAnswer<CoachText>;
}

export interface AnswerStorage {
  load: (handId: string) => Promise<unknown>;
  save: (entry: SavedHandAnswer) => Promise<void>;
}

/** The hash of what the models are told for this hand. */
export function handFactsHash(facts: HandFacts): string {
  const firstQuestionId = firstActionQuestion(facts)?.id ?? '';
  const selectionLines = questionSelectionContext(facts);
  const choices = learningChoiceLines(facts);
  const deviceChoices = deviceLearningChoiceLines(facts);
  const riverPrice = riverPriceGenerationBounds(facts);
  const told = [
    String(HAND_PROMPT_VERSION),
    riverPrice === null ? HAND_SYSTEM_INSTRUCTION : HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
    handPrompt(selectionLines, firstQuestionId, choices, riverPrice),
    riverPrice === null ? DEVICE_HAND_SYSTEM_INSTRUCTION : DEVICE_HAND_RIVER_PRICE_SYSTEM_INSTRUCTION,
    deviceHandPrompt(selectionLines, firstQuestionId, deviceChoices, riverPrice),
  ].join('\n');
  return seedFrom(told).toString(16).padStart(8, '0');
}

/** Checks a saved answer's words again against the current facts, with the same check a fresh answer gets. */
export function recheckHandAnswer(answer: CoachAnswer<CoachText>, facts: HandFacts): VerificationResult {
  return checkHandReply(answer.content, facts);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isCount = (value: unknown): boolean =>
  isObject(value) && typeof value.times === 'number' && typeof value.chances === 'number';

function isAgentRead(value: unknown): value is AgentReadFact | null {
  if (value === null) return true;
  return (
    isObject(value) &&
    typeof value.tag === 'string' &&
    typeof value.explanation === 'string' &&
    typeof value.handsWatched === 'number' &&
    isCount(value.foldedAfterFlop) &&
    isCount(value.foldedBeforeFlop) &&
    isCount(value.aggressiveAfterFlop)
  );
}

function isSavedAnswer(value: unknown): value is CoachAnswer<CoachText> {
  if (!isObject(value) || !isObject(value.content)) return false;
  const { content } = value;
  return (
    (value.source === 'on_device' || value.source === 'in_cloud') &&
    (value.model === null || typeof value.model === 'string') &&
    typeof content.headline === 'string' &&
    typeof content.explanation === 'string' &&
    typeof content.tip === 'string' &&
    typeof content.questionId === 'string' &&
    (content.betChips === undefined || Number.isSafeInteger(content.betChips)) &&
    typeof value.latencyMs === 'number'
  );
}

/** A stored row in the shape this version saves; anything else is ignored. */
export function isSavedHandAnswer(value: unknown): value is SavedHandAnswer {
  return (
    isObject(value) &&
    typeof value.handId === 'string' &&
    typeof value.factsHash === 'string' &&
    typeof value.savedAt === 'number' &&
    isAgentRead(value.agentRead) &&
    isSavedAnswer(value.answer)
  );
}

/** Saved answers for the visit, in memory, backed by the browser's database when there is one. Never throws. */
export class HandAnswerCache {
  private readonly memory = new Map<string, SavedHandAnswer>();

  constructor(private readonly storage: AnswerStorage | null) {}

  async find(handId: string): Promise<SavedHandAnswer | null> {
    const known = this.memory.get(handId);
    if (known !== undefined) return known;
    if (this.storage === null) return null;
    try {
      const stored = await this.storage.load(handId);
      if (!isSavedHandAnswer(stored) || stored.handId !== handId) return null;
      this.memory.set(handId, stored);
      return stored;
    } catch {
      // A blocked or broken database only means the model is asked again.
      return null;
    }
  }

  /** Keeps a model answer that passed the verifier; rule-book answers are not saved. */
  async keep(entry: SavedHandAnswer): Promise<void> {
    if (entry.answer.source === 'offline') return;
    this.memory.set(entry.handId, entry);
    if (this.storage === null) return;
    try {
      await this.storage.save(entry);
    } catch {
      // The answer stays saved for this visit.
    }
  }

  forgetAll(): void {
    this.memory.clear();
  }
}
