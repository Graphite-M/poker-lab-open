import { describe, expect, it } from 'vitest';
import { recordHand } from '../game/record';
import { call, check, fold, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import { buildHandFacts, seedFrom, toChips } from './facts';
import { evaluateRiverPriceBet, riverBreakEvenCallAmountChips, riverCallValueChips } from './riverPrice';
import { sampleTableHand } from './sampleHand';
import { deviceFactLines, factLines } from './wording';

const record = sampleTableHand();

describe('buildHandFacts', () => {
  const facts = buildHandFacts(record, { kind: 'table', iterations: 600 });

  it('describes the hand from the player’s side', () => {
    expect(facts.cards).toBe('9♥ 9♦');
    expect(facts.startingHand).toBe('Pair of nines');
    expect(facts.seat).toBe('Late');
    expect(facts.resultChips).toBe(-70);
  });

  it('lists every decision with the plan and the price', () => {
    expect(facts.decisions.map((decision) => [decision.street, decision.played, decision.plan, decision.matched])).toEqual([
      ['preflop', 'raise', 'raise', true],
      ['flop', 'call', 'fold', false],
      ['turn', 'fold', 'fold', true],
    ]);
    const flop = facts.decisions[1];
    expect(flop).toMatchObject({ board: 'K♠ 7♥ 2♦', holding: 'weak pair', potChips: 105, toCallChips: 40, callPricePct: 28 });
    expect(facts.mistakes).toBe(1);
  });

  it('measures the chance to win against the likely hands of the player who bet, and prices the mistake', () => {
    const [preflop, flop] = facts.decisions;
    expect(preflop?.chipCost).toBeNull();
    // Nobody had raised before the player's raise: random cards, and no call to price.
    expect(preflop).toMatchObject({ oddsBasis: { kind: 'random' }, callPricePct: null });
    // Against the hands that bet a king-high flop, a pair of nines wins less than the 28% price: the plan's fold is priced.
    expect(flop).toMatchObject({ oddsBasis: { kind: 'bet', raise: false }, oddsAgreeWithPlan: true, decidedBy: 'priceLimit', priceLimitPct: 20 });
    expect(flop?.winChancePct).toBeLessThan(28);
    expect(flop?.chipCost).toBeGreaterThan(0);
  });

  it('repeats exactly for the same hand', () => {
    expect(buildHandFacts(record, { kind: 'table', iterations: 600 })).toEqual(facts);
  });

  it('keeps names out of the fact sentences', () => {
    const text = factLines(facts).join('\n');
    for (const seat of record.seats) expect(text).not.toContain(seat.name);
  });

  it('adds how the agents read the player on table hands', () => {
    const withRead = buildHandFacts(record, {
      kind: 'table',
      iterations: 200,
      agentRead: {
        summary: {
          enabled: true,
          tag: 'Folds a lot to bets',
          explanation: 'They bet more often into you.',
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
      },
    });
    expect(withRead.agentRead).toMatchObject({ tag: 'Folds a lot to bets', handsWatched: 12, foldedAfterFlop: { times: 5, chances: 8 } });
    expect(factLines(withRead).join('\n')).toContain('you folded 5 of 8 times');
    // Gemini Nano gets the read in one sentence, without the counts.
    const device = deviceFactLines(withRead);
    expect(device.at(-1)).toBe('How the agents read you after 12 hands: "Folds a lot to bets". What they do about it: They bet more often into you.');
    expect(device.join('\n')).not.toContain('5 of 8');
  });
});

describe('the facts Gemini Nano gets', () => {
  const facts = buildHandFacts(record, { kind: 'table', iterations: 600 });
  const all = factLines(facts);
  const device = deviceFactLines(facts);

  it('keeps the hand, the decision that differed and the lesson, word for word', () => {
    expect(device).toEqual(all.filter((line) => !line.startsWith('Decision 1,') && !line.startsWith('Decision 3,')));
    expect(device.some((line) => line.startsWith('Decision 2, on the flop (K♠ 7♥ 2♦)'))).toBe(true);
    expect(device.at(-1)).toBe('Lesson for this hand: With a weak pair on the flop, fold if the bet exceeds one third of the pot before the bet.');
  });

  it('keeps only the last decision when every decision matched the plan', () => {
    const clean = { ...facts, mistakes: 0, decisions: facts.decisions.map((decision) => ({ ...decision, matched: true })) };
    const lines = deviceFactLines(clean);
    expect(lines.filter((line) => line.startsWith('Decision '))).toHaveLength(1);
    expect(lines.some((line) => line.startsWith('Decision 3, on the turn'))).toBe(true);
    expect(lines.some((line) => line.startsWith('Lesson for this hand'))).toBe(false);
  });

  it('is a subset of the full facts, so nothing Gemini Nano reads is new', () => {
    for (const line of device) expect(all).toContain(line);
    expect(device.join('\n').length).toBeLessThan(all.join('\n').length * 0.75);
  });
});

describe('chip cost', () => {
  it('estimates a fold that the plan and the odds both reject', () => {
    // Heads-up: the player (seat 0, button) flops top pair with ace-king and folds to a quarter-pot bet.
    const hand = table([1000, 1000], { deck: stackedDeck(['Ad Kd', '9c 8c'], 'Ah 7c 2s 4h Qd') });
    play(hand, [raiseTo(30), call, { type: 'bet', to: 15 }, fold]);
    const facts = buildHandFacts(recordHand(hand, 0, 'cost-test', 0), { kind: 'table', iterations: 800 });
    const flop = facts.decisions[1];
    expect(flop).toMatchObject({ street: 'flop', holding: 'top pair', played: 'fold', plan: 'call', matched: false, toCallChips: 15 });
    expect(flop?.callPricePct).toBe(17);
    // Calling 15 into 75 wins about 90% of the time against one random hand: worth about 0.9 x 90 - 15 chips.
    expect(flop?.chipCost).toBeGreaterThan(55);
    expect(flop?.chipCost).toBeLessThan(80);
    const explanation = factLines(facts).join('\n');
    expect(explanation).toContain('If calling reached showdown with no further betting, its estimated net value is about');
    expect(explanation).toContain('The amount put in differs from the plan by about');
  });

  it('does not price a raise or a raise-versus-fold difference as a call', () => {
    const bluff = table([1000, 1000], {
      deck: stackedDeck(['9h 5s', 'Ac Kc'], 'Ks 7h 2d 3s 8s'),
    });
    play(bluff, [raiseTo(30), call, { type: 'bet', to: 80 }, raiseTo(200), fold]);
    const bluffFacts = buildHandFacts(recordHand(bluff, 0, 'raise-not-call-cost', 0), { kind: 'table', iterations: 800 });
    const raised = bluffFacts.decisions[1];
    expect(raised).toMatchObject({ street: 'flop', played: 'raise', plan: 'fold', matched: false });
    expect(raised?.chipCost).toBeNull();
    expect(raised?.chipsAtStake).toBeGreaterThan(0);

    const value = table([1000, 1000], {
      deck: stackedDeck(['Ah Ad', '9c 8c'], 'Ac 7c 2s 4h Qd'),
    });
    play(value, [raiseTo(30), call, { type: 'bet', to: 15 }, fold]);
    const valueFacts = buildHandFacts(recordHand(value, 0, 'fold-not-raise-cost', 0), { kind: 'table', iterations: 800 });
    const folded = valueFacts.decisions[1];
    expect(folded).toMatchObject({ street: 'flop', played: 'fold', plan: 'raise', matched: false });
    expect(folded?.chipCost).toBeNull();
    expect(folded?.chipsAtStake).toBeGreaterThan(0);
  });
});

describe('river price counterfactual', () => {
  function riverPriceHand(stacks = [1000, 1000]) {
    const hand = table(stacks, {
      deck: stackedDeck(['Qs Qc', 'Ac Kc'], 'Ah 7c 2s 4h 5d'),
    });
    play(hand, [raiseTo(150), call, check, check, check, check, { type: 'bet', to: 100 }, fold]);
    return recordHand(hand, 0, 'river-price-example', 0);
  }

  it('offers an answerable heads-up river decision using a legal alternate bet and the displayed range', () => {
    const facts = buildHandFacts(riverPriceHand(), { kind: 'table', iterations: 2_000 });
    const river = facts.decisions.at(-1);

    expect(river).toMatchObject({
      street: 'river',
      opponentsLeft: 1,
      oddsBasis: { kind: 'bet', river: true, raise: false, others: 0 },
    });
    if (river?.riverPriceExercise == null) throw new Error('the legal river price example was not offered');
    const exercise = river.riverPriceExercise;
    const potBeforeBet = river.potChips - river.toCallChips;
    expect(exercise.breakEvenCallChips).toBe(riverBreakEvenCallAmountChips(potBeforeBet, river.winChancePct));
    expect(exercise.defaultBetChips).toBeGreaterThan(exercise.minBetChips);
    expect(exercise.defaultBetChips).toBeLessThan(exercise.maxBetChips);
    expect(exercise.defaultBetChips).not.toBe(exercise.recordedBetChips);
    const fallback = evaluateRiverPriceBet(exercise, exercise.defaultBetChips);
    expect(fallback).not.toBeNull();
    if (fallback === null) throw new Error('the deterministic default price was not valid');
    expect(fallback.callValueChips).toBeCloseTo(riverCallValueChips(potBeforeBet, fallback.betChips, river.winChancePct));
    expect(fallback.correctAction).toBe(fallback.callValueChips > 0 ? 'call' : 'fold');
    expect(exercise.callRanges.length).toBeGreaterThan(0);
    expect(exercise.foldRanges.length).toBeGreaterThan(0);
  });

  it('withholds the exercise from a multiway river, an all-in bet and a river raise after hero invested', () => {
    const multiway = table([1000, 1000, 1000], {
      deck: stackedDeck(['Qs Qc', 'Ac Kc', 'Jh Ts'], 'Ah 7c 2s 4h 5d'),
    });
    play(multiway, [raiseTo(150), call, call, check, check, check, check, check, check, { type: 'bet', to: 100 }, call, fold]);
    const multiwayFacts = buildHandFacts(recordHand(multiway, 0, 'river-multiway', 0), { kind: 'table', iterations: 200 });
    expect(multiwayFacts.decisions.at(-1)?.riverPriceExercise).toBeNull();

    const allIn = table([400, 400], {
      deck: stackedDeck(['Qs Qc', 'Ac Kc'], 'Ah 7c 2s 4h 5d'),
    });
    play(allIn, [raiseTo(30), call, check, check, check, check, { type: 'bet', to: 370 }, fold]);
    const allInFacts = buildHandFacts(recordHand(allIn, 0, 'river-all-in', 0), { kind: 'table', iterations: 200 });
    expect(allInFacts.decisions.at(-1)?.riverPriceExercise).toBeNull();

    const raised = table([1000, 1000], {
      deck: stackedDeck(['Qs Qc', 'Ac Kc'], 'Ah 7c 2s 4h 5d'),
    });
    play(raised, [raiseTo(150), call, check, check, check, check, { type: 'bet', to: 100 }, raiseTo(250), raiseTo(500), fold]);
    const raisedFacts = buildHandFacts(recordHand(raised, 0, 'river-raise', 0), { kind: 'table', iterations: 200 });
    expect(raisedFacts.decisions.at(-1)?.riverPriceExercise).toBeNull();
  });
});

describe('helpers', () => {
  it('converts table amounts to chips at ten chips per big blind', () => {
    expect(toChips(40, 10)).toBe(40);
    expect(toChips(25, 10)).toBe(25);
    expect(toChips(30, 2)).toBe(150);
  });

  it('gives a stable seed per text', () => {
    expect(seedFrom('a')).toBe(seedFrom('a'));
    expect(seedFrom('a')).not.toBe(seedFrom('b'));
  });
});
