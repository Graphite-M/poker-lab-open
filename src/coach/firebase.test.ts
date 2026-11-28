import { describe, expect, it } from 'vitest';
import { buildHandFacts } from './facts';
import { hybridParams } from './firebase';
import { promptSizes } from './nanoTiming';
import {
  DEVICE_HAND_SYSTEM_INSTRUCTION,
  HAND_REPLY,
  HAND_SYSTEM_INSTRUCTION,
  REVIEW_REPLY,
  REVIEW_SYSTEM_INSTRUCTION,
  deviceHandPrompt,
  handReplyForQuestionIds,
  handPrompt,
} from './prompts';
import { sampleTableHand } from './sampleHand';
import { deviceLearningChoiceLines, firstActionQuestion, learningChoiceLines, learningQuestionChoices, questionSelectionContext } from './learning';

describe('what a hand call hands to Chrome', () => {
  it("passes the call's deadline signal to the session and to the prompt, so a late Gemini Nano answer is stopped", () => {
    const signal = new AbortController().signal;
    const facts = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 400 });
    const ids = learningQuestionChoices(facts).map((choice) => choice.id);
    const format = handReplyForQuestionIds(ids);
    const params = hybridParams({ mode: 'prefer_on_device', cloudModel: 'gemini-3.5-flash-lite', systemInstruction: HAND_SYSTEM_INSTRUCTION, format, signal });
    expect(params.onDeviceParams?.createOptions?.signal).toBe(signal);
    expect(params.onDeviceParams?.promptOptions).toEqual({
      responseConstraint: format.deviceConstraint,
      omitResponseConstraintInput: true,
      signal,
    });
    expect(params.inCloudParams?.generationConfig?.responseSchema).toEqual(format.cloudSchema);
    expect(format.deviceConstraint.properties?.questionId?.enum).toEqual(ids);
    expect(format.cloudSchema.properties?.questionId?.enum).toEqual(ids);
    expect(format.deviceConstraint.additionalProperties).toBe(false);
  });

  it('leaves the generic reply schema usable when a hand has no follow-up choices', () => {
    const format = handReplyForQuestionIds([]);
    expect(format).toBe(HAND_REPLY);
    expect(format.deviceConstraint.properties?.questionId?.enum).toBeUndefined();
    expect(format.cloudSchema.properties?.questionId?.enum).toBeUndefined();
  });

  it('keeps the schema in Gemini Nano\'s context for the study plan, whose prompt does not name every length', () => {
    const params = hybridParams({ mode: 'prefer_on_device', cloudModel: 'gemini-3.5-flash-lite', systemInstruction: REVIEW_SYSTEM_INSTRUCTION, format: REVIEW_REPLY });
    expect(params.onDeviceParams?.promptOptions).toEqual({ responseConstraint: REVIEW_REPLY.deviceConstraint });
    expect(params.onDeviceParams?.createOptions).not.toHaveProperty('signal');
  });
});

describe("Gemini Nano's prompt size", () => {
  it('is well under the cloud wording for the sample hand, schema included', () => {
    const facts = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 400 });
    const { device, cloud } = promptSizes(facts);
    const firstQuestionId = firstActionQuestion(facts)?.id ?? '';
    const selectionLines = questionSelectionContext(facts);
    const choices = learningChoiceLines(facts);
    const deviceChoices = deviceLearningChoiceLines(facts);
    const format = handReplyForQuestionIds(learningQuestionChoices(facts).map((choice) => choice.id));
    expect(cloud).toBe(HAND_SYSTEM_INSTRUCTION.length + handPrompt(selectionLines, firstQuestionId, choices).length + JSON.stringify(format.cloudSchema).length);
    expect(device).toBe(DEVICE_HAND_SYSTEM_INSTRUCTION.length + deviceHandPrompt(selectionLines, firstQuestionId, deviceChoices).length);
    expect(device).toBeLessThan(cloud * 0.8);
    expect(device).toBeLessThan(1_600);
    expect(cloud).toBeLessThan(2_200);
    expect(deviceHandPrompt(selectionLines, firstQuestionId, deviceChoices)).toContain('"questionId"');
  });
});
