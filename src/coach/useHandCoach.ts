import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import type { AgentReadFact, HandFacts } from './facts';
import { answerHand, type CoachOffer, type HandAnswer, type HandAnswerInput, type HandDraft } from './handAnswer';
import { coachRuntime } from './runtime';

export type { CoachOffer };

/**
 * One coach explanation per finished hand, as an explicit state: no hand, waiting for the
 * answer, or answered. A new key (the next hand) aborts the call in flight, and an answer
 * that arrives for an old key is dropped, so a slow model can never show the previous hand.
 *
 * A checked model answer is saved under the hand's id and reused when the same hand is opened again
 * (back at Play Table, or in Hand Replay), so reopening a hand never asks a model twice.
 *
 * An answer may come with an offer the player can accept with one tap: "Explain this hand" for a
 * routine hand (no model is asked for those on its own), and for an imported hand that Gemini Nano
 * could not read, sending that hand's focus context (shown in full) to the cloud.
 */

export type HandCoachState =
  | { status: 'idle' }
  /** A model is being asked; `draft` is the rule-book explanation shown meanwhile, once the facts exist. */
  | { status: 'thinking'; draft: HandDraft | null }
  | ({ status: 'answered' } & HandAnswer)
  | { status: 'failed'; reason: string };

type Outcome = Exclude<HandCoachState, { status: 'idle' } | { status: 'thinking' }>;

export interface HandCoachRequest {
  /** The hand's id: one explanation per hand, saved under it. */
  key: string;
  kind?: HandFacts['kind'];
  /**
   * Builds the hand's facts. `savedRead` is the agents' read saved with an earlier answer for this
   * hand (null: none at the time), or undefined when nothing was saved.
   */
  build: (savedRead: AgentReadFact | null | undefined) => HandFacts;
}

export interface HandCoach {
  state: HandCoachState;
  /** Accepts the offer shown with the answer (the tap is the player's consent). */
  accept: (offer: CoachOffer) => void;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

export function useHandCoach(request: HandCoachRequest | null): HandCoach {
  const key = request?.key ?? null;
  // What the player tapped for which hand; a tap never carries over to another hand.
  const [taps, setTaps] = useState<{ key: string; asked: boolean; consented: boolean; retries: number } | null>(null);
  const asked = key !== null && taps?.key === key && taps.asked;
  const consented = key !== null && taps?.key === key && taps.consented;
  const retries = key !== null && taps?.key === key ? taps.retries : 0;
  const runKey = key === null ? null : `${key}:${asked ? 'asked' : 'auto'}:${consented ? 'sent' : 'kept'}:${String(retries)}`;
  const [settled, setSettled] = useState<{ runKey: string; outcome: Outcome } | null>(null);
  const [drafted, setDrafted] = useState<{ runKey: string; draft: HandDraft } | null>(null);
  const buildFacts = useEffectEvent((savedRead: AgentReadFact | null | undefined): HandFacts => {
    if (request === null) throw new Error('No hand to explain');
    return request.build(savedRead);
  });

  useEffect(() => {
    if (runKey === null) return undefined;
    const controller = new AbortController();
    const run = async (): Promise<void> => {
      // Let the finished hand paint before the facts are computed.
      await nextFrame();
      if (controller.signal.aborted || key === null) return;
      const input: HandAnswerInput = { key, build: (savedRead) => buildFacts(savedRead), consented, asked, retryCloud: retries > 0 };
      const result = await answerHand(
        input,
        {
          answers: coachRuntime.answers,
          environment: () => coachRuntime.environment(),
          onDraft: (draft) => {
            if (!controller.signal.aborted) setDrafted({ runKey, draft });
          },
        },
        controller.signal,
      );
      if (!controller.signal.aborted) setSettled({ runKey, outcome: { status: 'answered', ...result } });
    };
    run().catch((error: unknown) => {
      // An abort means the hand changed: nothing to show for the old hand.
      if (controller.signal.aborted) return;
      setSettled({ runKey, outcome: { status: 'failed', reason: error instanceof Error ? error.message : String(error) } });
    });
    return () => {
      controller.abort();
    };
  }, [runKey, key, consented, asked, retries]);

  const accept = useCallback(
    (offer: CoachOffer): void => {
      if (key === null) return;
      // Sending the focus context is a fresh request too; asking keeps any consent already given for this hand.
      setTaps((current) => {
        const same = current?.key === key ? current : { key, asked: false, consented: false, retries: 0 };
        if (offer.kind === 'explain') return { ...same, asked: true };
        if (offer.kind === 'sendSummary') return { ...same, asked: true, consented: true };
        return { ...same, asked: true, retries: same.retries + 1 };
      });
    },
    [key],
  );

  if (runKey === null) return { state: { status: 'idle' }, accept };
  if (settled !== null && settled.runKey === runKey) return { state: settled.outcome, accept };
  return { state: { status: 'thinking', draft: drafted !== null && drafted.runKey === runKey ? drafted.draft : null }, accept };
}
