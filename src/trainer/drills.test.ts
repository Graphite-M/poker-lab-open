import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import { evaluate } from '../core/evaluate';
import { handClassOf } from '../core/hands';
import { classifyMadeHand } from '../core/madeHand';
import { countOuts } from '../core/odds';
import { postflopAdvice, preflopAdvice } from '../core/schema';
import { nextQuestion, type Question } from './drills';

function many<Kind extends Question['drill']>(drill: Kind, count: number, seed = 5): Extract<Question, { drill: Kind }>[] {
  const rng = createRng(seed);
  return Array.from(Array(count).keys()).map(() => nextQuestion(drill, rng) as Extract<Question, { drill: Kind }>);
}

const distinct = (cards: number[]): boolean => new Set(cards).size === cards.length;
const share = (questions: Question[], answer: string): number =>
  questions.filter((question) => question.answer === answer).length / questions.length;

describe('preflop drill', () => {
  const questions = many('preflop', 400);

  it('grades against the schema', () => {
    for (const question of questions) {
      expect(question.handClass).toBe(handClassOf(question.hero[0], question.hero[1]));
      expect(question.answer).toBe(preflopAdvice(question.handClass, question.position, question.situation));
      expect(question.choices).toContain(question.answer);
    }
  });

  it('offers raise or fold first in, and adds call against a raise', () => {
    for (const question of questions) {
      expect(question.choices).toEqual(question.situation === 'unopened' ? ['raise', 'fold'] : ['raise', 'call', 'fold']);
    }
  });

  it('covers both situations and every seat', () => {
    expect(new Set(questions.map((question) => question.situation))).toEqual(new Set(['unopened', 'facingRaise']));
    expect(new Set(questions.map((question) => question.position))).toEqual(new Set(['early', 'middle', 'late', 'sb', 'bb']));
  });

  it('keeps the answers balanced instead of mostly fold', () => {
    expect(share(questions, 'fold')).toBeLessThan(0.6);
    expect(share(questions, 'raise')).toBeGreaterThan(0.25);
    expect(share(questions, 'call')).toBeGreaterThan(0.05);
  });

  it('labels each question with its situation and seat', () => {
    for (const question of questions) expect(question.bucket).toBe(`${question.situation}:${question.position}`);
  });
});

describe('postflop drill', () => {
  const questions = many('postflop', 300);

  it('grades against the schema', () => {
    for (const question of questions) {
      expect(distinct([...question.hero, ...question.board])).toBe(true);
      expect(question.spot.made).toBe(classifyMadeHand(question.hero, question.board));
      expect(question.answer).toBe(postflopAdvice(question.spot).action);
      expect(question.choices).toContain(question.answer);
    }
  });

  it('describes the pot the way the schema expects it', () => {
    for (const question of questions) {
      expect(question.spot.potBeforeCall).toBe(question.pot + question.bet);
      expect(question.spot.toCall).toBe(question.bet);
      expect(question.choices).toEqual(question.bet === 0 ? ['bet', 'check'] : ['raise', 'call', 'fold']);
    }
  });

  it('covers all five kinds of hand', () => {
    expect(new Set(questions.map((question) => question.bucket))).toEqual(
      new Set(['strong', 'topPair', 'weakPair', 'draw', 'nothing']),
    );
  });

  it('can keep focused weak-pair practice on call-or-fold spots, with both correct answers', () => {
    const questions = Array.from({ length: 50 }, (_, index) =>
      nextQuestion('postflop', createRng(index + 1), 'weakPair', true));
    expect(questions.every((question) => question.drill === 'postflop' && question.bucket === 'weakPair' && question.bet > 0)).toBe(true);
    expect(new Set(questions.map((question) => question.answer))).toEqual(new Set(['call', 'fold']));
  });

  it('never shows a draw on the river', () => {
    for (const question of questions) {
      if (question.spot.made === 'draw') expect(question.board.length).toBeLessThan(5);
    }
  });
});

describe('price drill', () => {
  const questions = many('price', 300);

  it('always shows a real draw', () => {
    for (const question of questions) {
      expect(classifyMadeHand(question.hero, question.board)).toBe('draw');
      expect(question.outs).toBe(countOuts(question.hero, question.board));
      expect(question.outs).toBeGreaterThanOrEqual(4);
    }
  });

  it('says call exactly when the chance beats the price', () => {
    for (const question of questions) {
      expect(question.price).toBeCloseTo(question.bet / (question.pot + 2 * question.bet));
      expect(question.answer).toBe(question.chance > question.price ? 'call' : 'fold');
    }
  });

  it('avoids questions that hinge on a rounding difference', () => {
    for (const question of questions) {
      expect(Math.abs(question.chance - question.price)).toBeGreaterThanOrEqual(0.02);
    }
  });

  it('counts two cards only for an all-in on the flop', () => {
    for (const question of questions) {
      const multiplier = question.allIn ? 4 : 2;
      expect(question.chance).toBeCloseTo((question.outs * multiplier) / 100);
      if (question.allIn) expect(question.board).toHaveLength(3);
    }
  });

  it('asks for both answers about equally', () => {
    expect(share(questions, 'call')).toBeGreaterThan(0.35);
    expect(share(questions, 'call')).toBeLessThan(0.65);
  });
});

describe('ranking drill', () => {
  const questions = many('ranking', 300);

  it('names the hand that really wins', () => {
    for (const question of questions) {
      expect(distinct([...question.first, ...question.second, ...question.board])).toBe(true);
      expect(question.board).toHaveLength(5);
      const first = evaluate([...question.first, ...question.board]);
      const second = evaluate([...question.second, ...question.board]);
      const expected = first > second ? 'first' : first < second ? 'second' : 'tie';
      expect(question.answer).toBe(expected);
    }
  });

  it('asks about both players', () => {
    expect(share(questions, 'first')).toBeGreaterThan(0.3);
    expect(share(questions, 'second')).toBeGreaterThan(0.3);
  });

  it('skips boards where nobody has at least a pair', () => {
    for (const question of questions) {
      expect(Math.max(question.firstCategory, question.secondCategory)).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('nextQuestion', () => {
  it('repeats exactly for the same seed', () => {
    expect(nextQuestion('postflop', createRng(8))).toEqual(nextQuestion('postflop', createRng(8)));
  });

  it('can be asked to practise one topic', () => {
    const rng = createRng(4);
    for (let round = 0; round < 40; round += 1) {
      expect(nextQuestion('preflop', rng, 'facingRaise:bb').bucket).toBe('facingRaise:bb');
      expect(nextQuestion('postflop', rng, 'weakPair').bucket).toBe('weakPair');
      expect(nextQuestion('price', rng, 'twoCards').bucket).toBe('twoCards');
      expect(nextQuestion('ranking', rng, 'kicker').bucket).toBe('kicker');
    }
  });

  it('ignores a topic it does not know', () => {
    expect(() => nextQuestion('preflop', createRng(1), 'nonsense')).not.toThrow();
  });
});
