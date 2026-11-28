import { describe, expect, it } from 'vitest';
import { emptyProgress, parseProgress, recordAnswer, resetDrill, totalAnswered, weakestBucket } from './progress';

describe('recordAnswer', () => {
  it('counts answers and correct answers per drill and topic', () => {
    let progress = emptyProgress();
    progress = recordAnswer(progress, 'preflop', 'unopened:early', true);
    progress = recordAnswer(progress, 'preflop', 'unopened:early', false);
    progress = recordAnswer(progress, 'price', 'oneCard', true);
    expect(progress.preflop).toMatchObject({ answered: 2, correct: 1 });
    expect(progress.preflop.buckets['unopened:early']).toEqual({ answered: 2, correct: 1 });
    expect(progress.price).toMatchObject({ answered: 1, correct: 1 });
    expect(progress.postflop.answered).toBe(0);
  });

  it('keeps the best streak after a wrong answer resets the current one', () => {
    let progress = emptyProgress();
    for (const correct of [true, true, true, false, true]) {
      progress = recordAnswer(progress, 'ranking', 'category', correct);
    }
    expect(progress.ranking).toMatchObject({ streak: 1, bestStreak: 3 });
  });

  it('leaves the previous value untouched', () => {
    const before = emptyProgress();
    const after = recordAnswer(before, 'preflop', 'unopened:late', true);
    expect(before.preflop.answered).toBe(0);
    expect(before.preflop.buckets).toEqual({});
    expect(after).not.toBe(before);
  });
});

describe('weakestBucket', () => {
  const answer = (bucket: string, results: boolean[]) =>
    results.reduce((progress, correct) => recordAnswer(progress, 'postflop', bucket, correct), emptyProgress());

  it('is unknown until a topic has enough answers', () => {
    expect(weakestBucket(answer('draw', [false, false]).postflop)).toBeNull();
  });

  it('picks the topic with the lowest share of correct answers', () => {
    let progress = answer('draw', [true, false, false]);
    for (const correct of [true, true, false]) progress = recordAnswer(progress, 'postflop', 'topPair', correct);
    expect(weakestBucket(progress.postflop)).toBe('draw');
  });

  it('is unknown once every topic is mastered', () => {
    expect(weakestBucket(answer('draw', [true, true, true, true]).postflop)).toBeNull();
  });
});

describe('parseProgress', () => {
  it('reads back what was saved', () => {
    const saved = recordAnswer(recordAnswer(emptyProgress(), 'preflop', 'unopened:sb', true), 'price', 'twoCards', false);
    expect(parseProgress(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  });

  it('starts fresh from anything unreadable', () => {
    for (const junk of [null, undefined, 'text', 42, [], { preflop: 'no' }]) {
      expect(parseProgress(junk)).toEqual(emptyProgress());
    }
  });

  it('drops numbers that cannot be right', () => {
    const tampered = { preflop: { answered: -3, correct: 9, streak: 1.5, bestStreak: 'x', buckets: { a: { answered: 2, correct: 5 } } } };
    const parsed = parseProgress(tampered);
    expect(parsed.preflop).toEqual({ answered: 0, correct: 0, streak: 0, bestStreak: 0, buckets: {} });
  });
});

describe('resetDrill', () => {
  const played = recordAnswer(recordAnswer(emptyProgress(), 'solver', 'turn:bet', true), 'preflop', 'unopened:late', false);

  it('puts one drill back to a fresh start and leaves the others alone', () => {
    const after = resetDrill(played, 'solver');
    expect(after.solver).toEqual(emptyProgress().solver);
    expect(after.preflop).toEqual(played.preflop);
    expect(played.solver.answered).toBe(1);
  });
});

describe('totalAnswered', () => {
  it('adds up the answers of every drill', () => {
    expect(totalAnswered(emptyProgress())).toBe(0);
    const played = recordAnswer(recordAnswer(emptyProgress(), 'solver', 'turn:bet', true), 'preflop', 'unopened:late', false);
    expect(totalAnswered(played)).toBe(2);
  });
});
