import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import type { DecisionView } from './engine';
import {
  createOpenAgentMemory,
  decideOpenAgent,
  observeOpenAgentAction,
  predictOpenAgentResponse,
  type OpenAgentVersion,
} from './juryAgents';
import { call, check, play, stackedDeck, table } from './testSupport';

const VERSION_IDS: OpenAgentVersion[] = ['r14', 'r15', 'r16'];

function postflopDecisionView(): DecisionView {
  const hand = table([1000, 1000], {
    deck: stackedDeck(['Ah Kd', '9c 8c'], 'As 7h 2d 3s 4c'),
  });
  play(hand, [call, check, check]);
  return hand.view();
}

function facedBetView(): DecisionView {
  const hand = table([1000, 1000], {
    deck: stackedDeck(['Ah Kd', '9c 8c'], 'As 7h 2d 3s 4c'),
  });
  play(hand, [call, check, check]);
  hand.act({ type: 'bet', to: 25 });
  return hand.view();
}

describe('open jury agents', () => {
  it('uses the same public updates without reading hidden cards', () => {
    const faced = facedBetView();
    const first = createOpenAgentMemory('r16');
    const second = createOpenAgentMemory('r16');
    const hiddenCardChange = { ...faced, hole: [0, 1] as [number, number] };

    observeOpenAgentAction(first, faced, { type: 'call' });
    observeOpenAgentAction(second, hiddenCardChange, { type: 'call' });

    expect(second.observations).toEqual(first.observations);
    expect(predictOpenAgentResponse(second, 0.2, 'flop')).toEqual(predictOpenAgentResponse(first, 0.2, 'flop'));
  });

  it('learns only from an actual response to a bet', () => {
    const memory = createOpenAgentMemory('r14');
    const faced = facedBetView();
    observeOpenAgentAction(memory, { ...faced, toCall: 0 }, { type: 'fold' });
    expect(memory.observations).toHaveLength(0);

    observeOpenAgentAction(memory, faced, { type: 'call' });
    expect(memory.observations).toHaveLength(1);
    expect(memory.observations[0]).toMatchObject({ street: 'flop', response: 'call' });
    expect(memory.observations[0]?.priceToPot).toBeCloseTo(25 / 20);
  });

  it('censors a fold or call when a raise was not legal', () => {
    const memory = createOpenAgentMemory('r16');
    const faced = facedBetView();
    observeOpenAgentAction(memory, faced, { type: 'call' }, { priceToPot: 0.5, raiseAvailable: false });
    expect(memory.observations).toHaveLength(0);
  });

  it('uses the public price after intervening calls when supplied by the table', () => {
    const memory = createOpenAgentMemory('r14');
    observeOpenAgentAction(memory, facedBetView(), { type: 'call' }, { priceToPot: 0.2, raiseAvailable: true });
    expect(memory.observations[0]?.priceToPot).toBe(0.2);
  });

  it('gates low evidence and does not extrapolate a distant price', () => {
    const memory = createOpenAgentMemory('r16');
    const faced = facedBetView();
    for (let count = 0; count < 3; count += 1) observeOpenAgentAction(memory, faced, { type: 'call' }, { priceToPot: 0.5, raiseAvailable: true });
    expect(predictOpenAgentResponse(memory, 0.5, 'flop').raise).toBeCloseTo(0.08);

    const farPrice = createOpenAgentMemory('r16');
    for (let count = 0; count < 120; count += 1) observeOpenAgentAction(farPrice, faced, { type: 'raise', to: 60 }, { priceToPot: 0.05, raiseAvailable: true });
    expect(predictOpenAgentResponse(farPrice, 4, 'flop').raise).toBeCloseTo(0.08);
  });

  it('keeps raise risk low after a long run of calls at the same price', () => {
    const memory = createOpenAgentMemory('r16');
    const faced = facedBetView();
    for (let hand = 0; hand < 240; hand += 1) observeOpenAgentAction(memory, faced, { type: 'call' });

    const response = predictOpenAgentResponse(memory, memory.observations[0]?.priceToPot ?? 0.5, 'flop');
    expect(response.raise).toBeLessThan(0.02);
    expect(response.call).toBeGreaterThan(0.9);
  });

  it('changes its response estimate when the observed reactions change', () => {
    const faced = facedBetView();
    const memories = VERSION_IDS.map((version) => createOpenAgentMemory(version));
    for (let index = 0; index < memories.length; index += 1) {
      const memory = memories[index];
      if (memory === undefined) throw new Error('Missing agent memory');
      for (let count = 0; count < 20; count += 1) observeOpenAgentAction(memory, faced, { type: 'call' });
      for (let count = 0; count < 12; count += 1) observeOpenAgentAction(memory, faced, { type: 'raise', to: 60 });
      for (let count = 0; count < 8; count += 1) observeOpenAgentAction(memory, faced, { type: 'fold' });
    }

    const estimates = memories.map((memory) => predictOpenAgentResponse(memory, 0.5, 'flop'));
    expect(new Set(estimates.map((estimate) => estimate.raise.toFixed(3))).size).toBeGreaterThan(1);
    for (const estimate of estimates) expect(estimate.fold + estimate.call + estimate.raise).toBeCloseTo(1);
  });

  it('changes its bet size after seeing calls instead of raises', () => {
    const faced = facedBetView();
    const callers = createOpenAgentMemory('r14');
    const raisers = createOpenAgentMemory('r14');
    for (let count = 0; count < 80; count += 1) {
      observeOpenAgentAction(callers, faced, { type: 'call' }, { priceToPot: 0.5, raiseAvailable: true });
      observeOpenAgentAction(raisers, faced, { type: 'raise', to: 60 }, { priceToPot: 0.5, raiseAvailable: true });
    }

    const view = postflopDecisionView();
    const responseToCalls = decideOpenAgent('r14', view, createRng(18), callers);
    const responseToRaises = decideOpenAgent('r14', view, createRng(18), raisers);
    expect(responseToCalls.to).toBeGreaterThan(responseToRaises.to ?? 0);
  });

  it('makes legal post-flop actions for all three versions', () => {
    const view = postflopDecisionView();
    for (const version of VERSION_IDS) {
      const memory = createOpenAgentMemory(version);
      const action = decideOpenAgent(version, view, createRng(45), memory);
      if (action.type === 'bet' || action.type === 'raise') {
        expect(view.legal.canRaise).toBe(true);
        expect(action.to).toBeGreaterThanOrEqual(view.legal.minRaiseTo);
        expect(action.to).toBeLessThanOrEqual(view.legal.maxRaiseTo);
      } else if (action.type === 'call') {
        expect(view.legal.callAmount).toBeGreaterThan(0);
      } else if (action.type === 'check') {
        expect(view.legal.canCheck).toBe(true);
      }
    }
  });
});
