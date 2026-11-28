import { parseSolverLibrary, type SolverLibrary, type SolverQuestion } from './solver';

/** Test data: a solver question as it is written in the file, before parsing. */

export const check = { kind: 'check', amount: 0, frequency: 1, value: 40, rangeFrequency: 0.6 };
export const bet = { kind: 'bet', amount: 73, frequency: 0, value: 31, rangeFrequency: 0.4 };

/** A turn question for the big blind with nothing bet yet; `changes` replaces any of its fields. */
export function rawQuestion(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: '000-0-0',
    scenario: 'single-raised',
    flopLine: 'check-check',
    seat: 0,
    street: 'turn',
    board: ['Kd', '7h', '2c', '9s'],
    hand: ['As', 'Qd'],
    pot: 110,
    stack: 945,
    toCall: 0,
    history: [],
    choices: [check, bet],
    equity: 0.47,
    ...changes,
  };
}

export const rawStep = (seat: number, kind: string, amount = 0, street = 'turn'): Record<string, unknown> => ({
  street,
  seat,
  kind,
  amount,
});

export const rawLibrary = (questions: unknown[]): unknown => ({ version: 1, bigBlind: 10, tolerance: 0.01, questions });

export const libraryOf = (...questions: Record<string, unknown>[]): SolverLibrary => parseSolverLibrary(rawLibrary(questions));

export function firstOf(library: SolverLibrary): SolverQuestion {
  const [question] = library.questions;
  if (question === undefined) throw new Error('the library is empty');
  return question;
}
