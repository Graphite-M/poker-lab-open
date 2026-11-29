import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import type { DecisionView } from './engine';
import {
  createOpenAgentMemory,
  decideOpenAgent,
  observeOpenAgentAction,
  predictOpenAgentResponse,
  type OpenAgentDecisionAudit,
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

function openSpotView(spot: 'flop' | 'draw' | 'turn' | 'river'): DecisionView {
  const draw = spot === 'draw';
  const hand = table([1000, 1000], {
    deck: stackedDeck(
      draw ? ['Ah Kh', '7d 6d'] : ['Ah Kd', '9c 8c'],
      draw ? 'Qh 9h 3c 2d 8s' : 'As 7h 2d 3s 4c',
    ),
  });
  play(hand, [call, check]);
  if (spot === 'turn') play(hand, [check, check]);
  if (spot === 'river') play(hand, [check, check, check, check]);
  return hand.view();
}

function memoryWithPattern(version: OpenAgentVersion, pattern: 'empty' | 'calls' | 'raises' | 'mixed') {
  const memory = createOpenAgentMemory(version);
  if (pattern === 'empty') return memory;
  const faced = facedBetView();
  for (let index = 0; index < (pattern === 'mixed' ? 31 : 40); index += 1) {
    const response = pattern === 'calls'
      ? 'call'
      : pattern === 'raises'
        ? 'raise'
        : index % 3 === 0
          ? 'fold'
          : index % 3 === 1
            ? 'call'
            : 'raise';
    const priceToPot = pattern === 'mixed' ? [0.25, 0.5, 0.75][index % 3] as number : 0.5;
    observeOpenAgentAction(memory, faced, { type: response, to: 60 }, { priceToPot, raiseAvailable: true });
  }
  return memory;
}

describe('open jury agents', () => {
  it('opens a value bet with top pair against two opponents', () => {
    const hand = table([1000, 1000, 1000], {
      deck: stackedDeck(['9c 6c', 'Ah 8d', 'Ac 4c'], 'As Kh 5d 3h 2d'),
    });
    play(hand, [call, call, check]);
    const view = hand.view();
    expect(view.opponents).toBe(2);
    expect(decideOpenAgent('r16', view, createRng(3), createOpenAgentMemory('r16'))).toEqual({ type: 'bet', to: 30 });
  });

  it('folds second pair when the multiway call needs more equity than the current hand has', () => {
    const hand = table([1000, 1000, 1000], {
      deck: stackedDeck(['9c 6c', 'Ac 4c', 'Kc Qd'], 'As Kh 5d 3h 2d'),
    });
    play(hand, [call, call, check, { type: 'bet', to: 15 }]);
    const view = hand.view();
    expect(view.opponents).toBe(2);
    expect(view.toCall / (view.pot + view.toCall)).toBe(0.25);
    expect(decideOpenAgent('r16', view, createRng(5), createOpenAgentMemory('r16'))).toEqual({ type: 'fold' });
  });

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

  it('keeps the uninstrumented action and RNG stream from public release d37a5c8', () => {
    // The expected actions and RNG sentinels were recorded before instrumentation at d37a5c8.
    const cases = [
      { version: 'r14', spot: 'flop', pattern: 'empty', seed: 4, action: { type: 'check' }, rngNext: 0.9026200084481388 },
      { version: 'r14', spot: 'flop', pattern: 'calls', seed: 15, action: { type: 'bet', to: 10 }, rngNext: 0.6366620408371091 },
      { version: 'r14', spot: 'turn', pattern: 'raises', seed: 29, action: { type: 'check' }, rngNext: 0.004846967523917556 },
      { version: 'r14', spot: 'river', pattern: 'mixed', seed: 36, action: { type: 'bet', to: 10 }, rngNext: 0.7765426926780492 },
      { version: 'r15', spot: 'draw', pattern: 'empty', seed: 42, action: { type: 'check' }, rngNext: 0.8677350310608745 },
      { version: 'r15', spot: 'flop', pattern: 'calls', seed: 53, action: { type: 'check' }, rngNext: 0.10102555598132312 },
      { version: 'r15', spot: 'turn', pattern: 'raises', seed: 64, action: { type: 'check' }, rngNext: 0.9769246333744377 },
      { version: 'r15', spot: 'river', pattern: 'mixed', seed: 75, action: { type: 'check' }, rngNext: 0.2645508823916316 },
      { version: 'r16', spot: 'flop', pattern: 'empty', seed: 86, action: { type: 'check' }, rngNext: 0.4269746958743781 },
      { version: 'r16', spot: 'draw', pattern: 'calls', seed: 97, action: { type: 'check' }, rngNext: 0.6287409933283925 },
      { version: 'r16', spot: 'turn', pattern: 'raises', seed: 108, action: { type: 'check' }, rngNext: 0.05721299722790718 },
      { version: 'r16', spot: 'river', pattern: 'mixed', seed: 119, action: { type: 'check' }, rngNext: 0.8612970577087253 },
    ] as const;

    for (const testCase of cases) {
      const rng = createRng(testCase.seed);
      const action = decideOpenAgent(
        testCase.version,
        openSpotView(testCase.spot),
        rng,
        memoryWithPattern(testCase.version, testCase.pattern),
      );
      expect(action).toEqual(testCase.action);
      expect(rng()).toBeCloseTo(testCase.rngNext, 14);
    }
  });

  it('audits the same opening decision without consuming more randomness', () => {
    for (const version of VERSION_IDS) {
      const memory = memoryWithPattern(version, 'empty');
      const view = openSpotView('flop');
      const plainRng = createRng(3);
      const plainAction = decideOpenAgent(version, view, plainRng, memory);
      const plainNext = plainRng();
      const tracedRng = createRng(3);
      const audits: OpenAgentDecisionAudit[] = [];
      const tracedAction = decideOpenAgent(version, view, tracedRng, memory, (nextAudit) => {
        audits.push(nextAudit);
      });
      const tracedNext = tracedRng();
      const emptyRng = createRng(3);
      const emptyMemoryAction = decideOpenAgent(version, view, emptyRng, createOpenAgentMemory(version));
      const audit = audits[0];

      expect(tracedAction).toEqual(plainAction);
      expect(tracedNext).toBe(plainNext);
      expect(emptyMemoryAction).toEqual(plainAction);
      expect(emptyRng()).toBe(plainNext);
      expect(audit).toBeDefined();
      expect(audit?.actualAction).toEqual(plainAction);
      expect(audit?.emptyMemoryAction).toEqual(emptyMemoryAction);
    }
  });

  it('shows a real R16 size change from earlier public calls at the same decision', () => {
    const faced = facedBetView();
    const learned = createOpenAgentMemory('r16');
    for (let index = 0; index < 80; index += 1) {
      observeOpenAgentAction(learned, faced, { type: 'call' }, { priceToPot: 0.5, raiseAvailable: true });
    }
    const view = openSpotView('flop');
    const plainRng = createRng(3);
    const plainAction = decideOpenAgent('r16', view, plainRng, learned);
    const plainNext = plainRng();
    const audits: OpenAgentDecisionAudit[] = [];
    const tracedRng = createRng(3);
    const action = decideOpenAgent('r16', view, tracedRng, learned, (entry) => audits.push(entry));
    const audit = audits[0];
    const coldRng = createRng(3);
    const coldAction = decideOpenAgent('r16', view, coldRng, createOpenAgentMemory('r16'));
    const coldNext = coldRng();

    expect(action).toEqual({ type: 'bet', to: 13 });
    expect(action).toEqual(plainAction);
    expect(tracedRng()).toBe(plainNext);
    expect(coldAction).toEqual({ type: 'bet', to: 10 });
    expect(coldNext).toBe(plainNext);
    expect(audit?.emptyMemoryAction).toEqual(coldAction);
    expect(audit).toEqual({ actualAction: { type: 'bet', to: 13 }, emptyMemoryAction: { type: 'bet', to: 10 } });
  });
});
