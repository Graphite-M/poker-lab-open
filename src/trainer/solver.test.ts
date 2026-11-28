import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createRng, parseCard } from '../core/cards';
import {
  choiceCosts,
  gradeChoice,
  parseSolverLibrary,
  pickSolverQuestion,
  solverMove,
  topicOf,
  type SolverLibrary,
  type SolverQuestion,
} from './solver';
import { bet, check, firstOf, libraryOf, rawLibrary, rawQuestion, rawStep } from './solverTestSupport';

describe('parseSolverLibrary', () => {
  it('reads a question and turns its cards into the cards of the app', () => {
    const library = libraryOf(rawQuestion());
    const question = firstOf(library);
    expect(library).toMatchObject({ bigBlind: 10, tolerance: 0.01 });
    expect(question.board).toEqual(['Kd', '7h', '2c', '9s'].map(parseCard));
    expect(question.hand).toEqual([parseCard('As'), parseCard('Qd')]);
    expect(question.choices).toEqual([check, bet]);
  });

  it.each([
    { reason: 'a version it does not know', raw: { version: 2, bigBlind: 10, tolerance: 0.01, questions: [rawQuestion()] } },
    { reason: 'no questions', raw: rawLibrary([]) },
    { reason: 'a big blind of zero', raw: { version: 1, bigBlind: 0, tolerance: 0.01, questions: [rawQuestion()] } },
    { reason: 'a move it does not know', raw: rawLibrary([rawQuestion({ choices: [check, { ...bet, kind: 'limp' }] })]) },
    { reason: 'a single choice', raw: rawLibrary([rawQuestion({ choices: [check] })]) },
    { reason: 'the same choice twice', raw: rawLibrary([rawQuestion({ choices: [check, check] })]) },
    { reason: 'a flop without a turn card', raw: rawLibrary([rawQuestion({ board: ['Kd', '7h', '2c'] })]) },
    { reason: 'a river question without a river card', raw: rawLibrary([rawQuestion({ street: 'river' })]) },
    { reason: 'a hand that repeats a board card', raw: rawLibrary([rawQuestion({ hand: ['Kd', 'Qd'] })]) },
    { reason: 'a card that does not exist', raw: rawLibrary([rawQuestion({ hand: ['As', 'Xx'] })]) },
    { reason: 'a value that is not a number', raw: rawLibrary([rawQuestion({ choices: [check, { ...bet, value: null }] })]) },
    { reason: 'a frequency above one', raw: rawLibrary([rawQuestion({ choices: [check, { ...bet, frequency: 1.4 }] })]) },
    { reason: 'an empty pot', raw: rawLibrary([rawQuestion({ pot: 0 })]) },
    { reason: 'a seat that does not exist', raw: rawLibrary([rawQuestion({ seat: 2 })]) },
    { reason: 'something that is not a library', raw: 'solver' },
  ])('refuses $reason', ({ raw }) => {
    expect(() => parseSolverLibrary(raw)).toThrow();
  });
});

describe('choiceCosts', () => {
  it('measures every choice against the best one', () => {
    expect(choiceCosts(firstOf(libraryOf(rawQuestion())))).toEqual([0, 9]);
  });
});

describe('gradeChoice', () => {
  it('accepts the best choice and names it', () => {
    const library = libraryOf(rawQuestion());
    expect(gradeChoice(library, firstOf(library), 0)).toEqual({ correct: true, cost: 0, best: 0 });
  });

  it('rejects a choice that costs more than the allowed share of the pot', () => {
    const library = libraryOf(rawQuestion());
    // 9 chips against a pot of 110, where one percent is 1.1 chips.
    expect(gradeChoice(library, firstOf(library), 1)).toEqual({ correct: false, cost: 9, best: 0 });
  });

  it('accepts a choice that is not the best but costs next to nothing', () => {
    const library = libraryOf(rawQuestion({ choices: [check, { ...bet, value: 39.2 }] }));
    const verdict = gradeChoice(library, firstOf(library), 1);
    expect(verdict.correct).toBe(true);
    expect(verdict.best).toBe(0);
    expect(verdict.cost).toBeCloseTo(0.8);
  });
});

describe('solverMove', () => {
  it('names the move the solver makes most often when several cost the same', () => {
    // The solver shoves 96% of the time; the call it mixes in is worth a hair more.
    const fold = { kind: 'fold', amount: 0, frequency: 0, value: 0, rangeFrequency: 0.3 };
    const call = { kind: 'call', amount: 536, frequency: 0.039, value: 775.95, rangeFrequency: 0.2 };
    const shove = { kind: 'allin', amount: 800, frequency: 0.961, value: 775.94, rangeFrequency: 0.5 };
    const library = libraryOf(rawQuestion({ pot: 1464, toCall: 536, choices: [fold, call, shove] }));
    expect(solverMove(library, firstOf(library))).toBe(2);
    expect(gradeChoice(library, firstOf(library), 1)).toMatchObject({ correct: true, best: 2 });
    expect(gradeChoice(library, firstOf(library), 0)).toMatchObject({ correct: false, best: 2 });
  });

  it('does not name a move the solver makes often if that move costs something', () => {
    const often = { ...check, frequency: 0.7, value: 31 };
    const rarely = { ...bet, frequency: 0.3, value: 40 };
    const library = libraryOf(rawQuestion({ choices: [often, rarely] }));
    expect(solverMove(library, firstOf(library))).toBe(1);
  });
});

describe('topicOf', () => {
  const step = rawStep;
  const topic = (changes: Record<string, unknown>): string => topicOf(firstOf(libraryOf(rawQuestion(changes))));

  it('tells apart acting unbet, facing a bet and facing a raise', () => {
    expect(topic({})).toBe('turn:open');
    expect(topic({ seat: 1, history: [step(0, 'check')] })).toBe('turn:open');
    expect(topic({ seat: 1, history: [step(0, 'bet', 73)], toCall: 73 })).toBe('turn:bet');
    expect(topic({ history: [step(0, 'bet', 73), step(1, 'raise', 219)], toCall: 146 })).toBe('turn:raise');
    expect(topic({ history: [step(0, 'check'), step(1, 'allin', 945)], toCall: 945 })).toBe('turn:bet');
  });

  it('looks only at the betting of the street being played', () => {
    const river = { street: 'river', board: ['Kd', '7h', '2c', '9s', '3d'], seat: 0 };
    expect(topic({ ...river, history: [step(0, 'bet', 73), step(1, 'call', 73)] })).toBe('river:open');
  });
});

describe('pickSolverQuestion', () => {
  const facingBet = rawQuestion({ id: 'bet', seat: 1, history: [{ street: 'turn', seat: 0, kind: 'bet', amount: 73 }], toCall: 73 });
  const library = libraryOf(rawQuestion({ id: 'open-a' }), rawQuestion({ id: 'open-b' }), facingBet);

  it('stays on the topic it is asked to practise', () => {
    const rng = createRng(3);
    for (let round = 0; round < 20; round += 1) {
      expect(pickSolverQuestion(library, rng, { topic: 'turn:bet' }).id).toBe('bet');
    }
  });

  it('ignores a topic the library does not have', () => {
    const seen = new Set<string>();
    const rng = createRng(5);
    for (let round = 0; round < 60; round += 1) seen.add(pickSolverQuestion(library, rng, { topic: 'river:raise' }).id);
    expect(seen).toEqual(new Set(['open-a', 'open-b', 'bet']));
  });

  it('does not ask the same question twice in a row when it has another', () => {
    const rng = createRng(7);
    for (let round = 0; round < 40; round += 1) {
      expect(pickSolverQuestion(library, rng, { topic: 'turn:open', after: 'open-a' }).id).toBe('open-b');
    }
    expect(pickSolverQuestion(library, rng, { topic: 'turn:bet', after: 'bet' }).id).toBe('bet');
  });
});

describe('the library shipped with the app', () => {
  let shipped: SolverLibrary;
  beforeAll(() => {
    shipped = parseSolverLibrary(JSON.parse(readFileSync('public/showdown-drills.json', 'utf8')) as unknown);
  });

  it('covers both streets, both seats and every topic with enough questions to train on', () => {
    expect(shipped.questions).toHaveLength(1400);
    const count = (test: (question: SolverQuestion) => boolean): number => shipped.questions.filter(test).length;
    for (const street of ['turn', 'river'] as const) expect(count((question) => question.street === street)).toBeGreaterThan(200);
    for (const seat of [0, 1] as const) expect(count((question) => question.seat === seat)).toBeGreaterThan(200);
    for (const topic of ['turn:open', 'turn:bet', 'turn:raise', 'river:open', 'river:bet', 'river:raise']) {
      expect(count((question) => topicOf(question) === topic)).toBeGreaterThan(40);
    }
  });

  it('asks only where the answer is clear-cut: no choice sits near the line between right and wrong', () => {
    for (const question of shipped.questions) {
      const costs = choiceCosts(question);
      const allowed = shipped.tolerance * question.pot;
      // The generator keeps a margin on both sides of the tolerance; half and double it are both inside that margin.
      expect(costs.every((cost) => cost <= allowed * 0.6 || cost >= allowed * 1.9)).toBe(true);
      expect(costs.some((cost) => cost > allowed)).toBe(true);
    }
  });

  it('uses net expected chips and legal final actions for every original exercise', () => {
    for (const question of shipped.questions) {
      const [first, second] = question.choices;
      if (first === undefined || second === undefined) throw new Error(question.id);
      if (question.toCall === 0) {
        expect([first.kind, second.kind]).toEqual(['check', 'bet']);
        expect(first.value).toBeCloseTo(question.equity * question.pot, 1);
        expect(second.amount).toBe(question.stack);
      } else {
        expect([first.kind, second.kind]).toEqual(['fold', 'call']);
        expect(first.value).toBe(0);
        expect(second.amount).toBe(question.toCall);
        expect(second.value).toBeCloseTo(question.equity * (question.pot + question.toCall) - question.toCall, 1);
      }
      expect(question.id).toMatch(/^sd-/u);
    }
  });

  it('never repeats an identifier', () => {
    expect(new Set(shipped.questions.map((question) => question.id)).size).toBe(shipped.questions.length);
  });
});
