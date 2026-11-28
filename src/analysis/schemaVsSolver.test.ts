import { describe, expect, it } from 'vitest';
import { firstOf, libraryOf, rawQuestion, rawStep } from '../trainer/solverTestSupport';
import { checkSchema, schemaSpotOf, summarizeSchema } from './schemaVsSolver';

// The board of the test question is Kd 7h 2c 9s: no flush is possible and few straights are.
const TWO_PAIR = ['Ks', '7s'];
const TOP_PAIR = ['As', 'Kc'];
const NOTHING = ['4s', '3d'];

const choice = (kind: string, value: number, amount = 0): Record<string, unknown> => ({
  kind,
  amount,
  frequency: 0,
  value,
  rangeFrequency: 0.3,
});

const spotOf = (changes: Record<string, unknown>) => schemaSpotOf(firstOf(libraryOf(rawQuestion(changes))));

function checkOf(changes: Record<string, unknown>) {
  const library = libraryOf(rawQuestion(changes));
  return checkSchema(library, firstOf(library));
}

describe('schemaSpotOf', () => {
  it('passes the hand, the pot and the price on to the schema', () => {
    const spot = spotOf({ hand: TOP_PAIR, seat: 1, pot: 183, toCall: 73, history: [rawStep(0, 'bet', 73)] });
    expect(spot).toMatchObject({ made: 'topPair', cardsToCome: 1, potBeforeCall: 183, toCall: 73 });
  });

  it('counts the flop bet for the seat that made it', () => {
    expect(spotOf({ flopLine: 'check-check' }).streetsBet).toBe(0);
    expect(spotOf({ flopLine: 'check-bet-call', seat: 1, history: [rawStep(0, 'check')] }).streetsBet).toBe(1);
    expect(spotOf({ flopLine: 'check-bet-call', seat: 0 }).streetsBet).toBe(0);
    expect(spotOf({ scenario: 'three-bet', flopLine: 'bet-call', seat: 0 }).streetsBet).toBe(1);
    expect(spotOf({ scenario: 'three-bet', flopLine: 'bet-call', seat: 1, history: [rawStep(0, 'check')] }).streetsBet).toBe(0);
  });

  it('counts each later street the hero bet or raised on once', () => {
    const river = { street: 'river', board: ['Kd', '7h', '2c', '9s', '3h'] };
    const betThenCalled = [rawStep(0, 'bet', 73), rawStep(1, 'call', 73)];
    expect(spotOf({ ...river, flopLine: 'check-check', history: betThenCalled }).streetsBet).toBe(1);
    expect(spotOf({ ...river, scenario: 'three-bet', flopLine: 'bet-call', history: betThenCalled }).streetsBet).toBe(2);
    // The opponent's bets are not the hero's.
    expect(spotOf({ ...river, seat: 1, flopLine: 'check-check', history: betThenCalled }).streetsBet).toBe(0);
  });

  it('knows a raise from a first bet', () => {
    const raised = [rawStep(0, 'bet', 73), rawStep(1, 'raise', 219)];
    expect(spotOf({ history: raised, toCall: 146 })).toMatchObject({ facingRaise: true, streetsBet: 1 });
    expect(spotOf({ seat: 1, history: [rawStep(0, 'bet', 73)], toCall: 73 }).facingRaise).toBe(false);
  });

  it('sees that a call ends the betting when the opponent is all-in', () => {
    expect(spotOf({ seat: 1, history: [rawStep(0, 'allin', 945)], toCall: 945, stack: 945 }).callEndsBetting).toBe(true);
    expect(spotOf({ seat: 1, history: [rawStep(0, 'bet', 73)], toCall: 73, stack: 945 }).callEndsBetting).toBe(false);
  });
});

describe('checkSchema', () => {
  it('prices the bet the schema makes with a strong hand', () => {
    const result = checkOf({ hand: TWO_PAIR, choices: [choice('check', 40), choice('bet', 52, 73)] });
    expect(result).toMatchObject({ advice: 'bet', move: 'bet', cost: 0, agrees: true, best: 'bet' });
  });

  it('prices a check that gives up value', () => {
    const result = checkOf({ hand: NOTHING, choices: [choice('check', 10), choice('bet', 19, 73)] });
    expect(result).toMatchObject({ advice: 'check', move: 'check', cost: 9, agrees: false, best: 'bet' });
  });

  it('takes an all-in for the bet or the raise when that is the only size on offer', () => {
    expect(checkOf({ hand: TWO_PAIR, choices: [choice('check', 40), choice('allin', 55, 945)] }).move).toBe('allin');
    const facingBet = { hand: TWO_PAIR, seat: 1, history: [rawStep(0, 'bet', 73)], toCall: 73 };
    const choices = [choice('fold', 0), choice('call', 60, 73), choice('allin', 70, 945)];
    expect(checkOf({ ...facingBet, choices })).toMatchObject({ advice: 'raise', move: 'allin', cost: 0 });
  });

  it('calls with a hand the schema would raise when the opponent is already all-in', () => {
    const allIn = { hand: TWO_PAIR, seat: 1, history: [rawStep(0, 'allin', 945)], toCall: 945, stack: 945 };
    const result = checkOf({ ...allIn, choices: [choice('fold', 0), choice('call', 300, 945)] });
    expect(result).toMatchObject({ advice: 'raise', move: 'call', cost: 0, agrees: true });
  });

  it('has no price for a move the solver practically never makes there', () => {
    const facingBet = { hand: TWO_PAIR, seat: 1, history: [rawStep(0, 'bet', 73)], toCall: 73, stack: 945 };
    const result = checkOf({ ...facingBet, choices: [choice('fold', 0), choice('call', 60, 73)] });
    expect(result).toMatchObject({ advice: 'raise', move: null, cost: null, agrees: false, best: 'call' });
  });

  it('agrees when the schema folds a hand the solver folds', () => {
    const facingBet = { hand: NOTHING, seat: 1, history: [rawStep(0, 'bet', 73)], toCall: 73 };
    const result = checkOf({ ...facingBet, choices: [choice('fold', 0), choice('call', -20, 73)] });
    expect(result).toMatchObject({ advice: 'fold', move: 'fold', cost: 0, agrees: true });
  });

  it('accepts a move that is not the best but costs next to nothing', () => {
    // 0.8 chips against a pot of 110, where the allowed one percent is 1.1 chips.
    const result = checkOf({ hand: TWO_PAIR, choices: [choice('check', 52), choice('bet', 51.2, 73)] });
    expect(result.agrees).toBe(true);
    expect(result.cost).toBeCloseTo(0.8);
    expect(result.best).toBe('check');
  });
});

describe('summarizeSchema', () => {
  it('counts agreement and the cost of the misses per group', () => {
    const library = libraryOf(
      rawQuestion({ id: 'a', hand: TWO_PAIR, choices: [choice('check', 40), choice('bet', 52, 73)] }),
      rawQuestion({ id: 'b', hand: TWO_PAIR, choices: [choice('check', 52), choice('bet', 41, 73)] }),
      rawQuestion({ id: 'c', hand: NOTHING, choices: [choice('check', 10), choice('bet', 19, 73)] }),
      rawQuestion({
        id: 'd',
        hand: TWO_PAIR,
        seat: 1,
        history: [rawStep(0, 'bet', 73)],
        toCall: 73,
        choices: [choice('fold', 0), choice('call', 60, 73)],
      }),
    );
    const groups = summarizeSchema(library, ({ result }) => result.spot.made);

    expect(groups.map((group) => group.key)).toEqual(['strong', 'nothing']);
    expect(groups[0]).toMatchObject({ questions: 3, agreed: 1, priced: 1, unpriced: 1 });
    // One priced miss: 11 chips in a pot of 110, which is 1.1 big blinds.
    expect(groups[0]?.meanCostOfPot).toBeCloseTo(0.1);
    expect(groups[0]?.meanCostBigBlinds).toBeCloseTo(1.1);
    expect(groups[1]).toMatchObject({ questions: 1, agreed: 0, priced: 1, unpriced: 0 });
  });
});
