import { describe, expect, it } from 'vitest';
import { createR9Agent } from './agent';
import type { DecisionView, LoggedAction } from '../engine';

function preflopView(seat: number): DecisionView {
  return {
    seat,
    hole: [0, 5],
    board: [],
    street: 'preflop',
    position: 'late',
    pot: 15,
    toCall: 10,
    currentBet: 10,
    streetBet: 0,
    stack: 100,
    bigBlind: 10,
    legal: { canCheck: false, callAmount: 10, canRaise: true, minRaiseTo: 30, maxRaiseTo: 100 },
    opponents: 1,
    situation: 'unopened',
    callers: 0,
    streetsBet: 0,
    facingRaise: false,
    callEndsBetting: false,
  };
}

function riverView(stack: number): DecisionView {
  return {
    ...preflopView(1),
    hole: [48, 49],
    board: [0, 5, 10, 15, 20],
    street: 'river',
    pot: 100,
    toCall: 0,
    currentBet: 0,
    streetBet: 0,
    stack,
    legal: { canCheck: true, callAmount: 0, canRaise: true, minRaiseTo: 2, maxRaiseTo: stack },
    opponents: 1,
    streetsBet: 1,
  };
}

describe('R9 public agent adapter', () => {
  it('uses the caller-provided variate and exposes only action-level trace fields', () => {
    const agent = createR9Agent();
    const base = { type: 'call' as const };
    const result = agent.choose(preflopView(1), 0, null, base, 0.25);

    expect(result).toEqual(base);
    expect(agent.trace()).toMatchObject({
      street: 'preflop',
      actorSeat: 1,
      targetSeat: 0,
      base,
      proposal: base,
      selected: base,
      reason: 'base-action',
    });
    expect(Object.keys(agent.trace() ?? {}).sort()).toEqual([
      'actorSeat', 'base', 'nextSeat', 'observedRiverResponses', 'proposal', 'reason', 'selected', 'street', 'targetSeat',
    ]);
    expect(agent.metrics().changedFromBase).toBe(0);
  });

  it('replays public observations using the actual table size from heads-up through nine seats', () => {
    for (let seatCount = 2; seatCount <= 9; seatCount += 1) {
      const actor = 0;
      const target = seatCount - 1;
      const agent = createR9Agent();
      const actions: LoggedAction[] = [
        { street: 'flop', seat: actor, type: 'bet', amount: 20, to: 20 },
        { street: 'flop', seat: target, type: 'call', amount: 20, to: 20 },
      ];

      agent.finish(actions, 0, actor, target, seatCount);

      expect(agent.metrics()).toMatchObject({
        actorSeat: actor,
        targetSeat: target,
        seatCount,
        publicObservations: 1,
        ownResponses: 1,
        lastCompletedHandIndex: 0,
      });
    }
  });

  it('pins the seats on the first completed hand even if the agent had no decision', () => {
    const agent = createR9Agent();
    agent.finish([], 0, 6, 1, 7);
    expect(agent.metrics()).toMatchObject({ actorSeat: 6, targetSeat: 1, seatCount: 7 });
    expect(() => agent.choose(preflopView(5), 1, null, { type: 'call' }, 0.5)).toThrow(/actor seat/);
  });

  it('does not count a duplicate hand as new public evidence', () => {
    const agent = createR9Agent();
    const actions: LoggedAction[] = [
      { street: 'flop', seat: 0, type: 'bet', amount: 20, to: 20 },
      { street: 'flop', seat: 1, type: 'call', amount: 20, to: 20 },
    ];
    agent.finish(actions, 2, 0, 1, 2);
    agent.finish(actions, 2, 0, 1, 2);
    expect(agent.metrics().publicObservations).toBe(1);
  });

  it('guards only a cold changed river all-in and unlocks after a public response', () => {
    const agent = createR9Agent();
    const base = { type: 'bet' as const, to: 25 };
    const cold = agent.choose(riverView(80), 0, 0, base, 0);

    expect(cold).toEqual(base);
    expect(agent.trace()).toMatchObject({
      proposal: { type: 'bet', to: 80 },
      selected: base,
      reason: 'cold-river-all-in-guard',
    });

    agent.finish([
      { street: 'river', seat: 1, type: 'bet', amount: 25, to: 25 },
      { street: 'river', seat: 0, type: 'call', amount: 25, to: 25 },
    ], 0, 1, 0, 2);
    expect(agent.metrics().observedRiverResponses).toBe(1);

    const afterResponse = agent.choose(riverView(80), 0, 0, base, 0);
    expect(afterResponse).toEqual({ type: 'bet', to: 80 });
    expect(agent.trace()?.reason).toBe('macro-r3');
    expect(agent.metrics()).toMatchObject({ changedFromBase: 1, coldAllInsPrevented: 1 });
  });
});
