import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildHandFacts } from '../coach/facts';
import { DEFAULT_COACH_POLICY } from '../coach/policy';
import { defaultFollowUpQuestion, firstActionQuestion } from '../coach/learning';
import { buildSessionAggregate, offlineStudyPlan, recommendPractice } from '../coach/sessionReview';
import { offlineCoachText } from '../coach/wording';
import { analyze } from './analyze';
import { DEMO_HAND_STORIES, syntheticDemoHistory } from './demoHistory';
import { readHandFile } from './importHands';

const text = syntheticDemoHistory();
const records = readHandFile(text).records;

describe('the synthetic demo hand history', () => {
  it('matches the bundled sample history, as generated (`pnpm demo-history`)', () => {
    expect(readFileSync(new URL('../../docs/synthetic-demo-hand-history.txt', import.meta.url), 'utf8')).toBe(text);
  });

  it('imports as 24 labelled hands, enough for a study plan', () => {
    const file = readHandFile(text);
    expect(file.kind).toBe('pokerstars');
    expect(file.skipped).toEqual({});
    expect(records).toHaveLength(DEMO_HAND_STORIES.length);
    expect(records.every((record) => record.source === 'import' && record.id.startsWith('demo-'))).toBe(true);
    expect(records.length).toBeGreaterThanOrEqual(DEFAULT_COACH_POLICY.reviewMinHands);
  });

  it('carries the leaks beginners show most, and about a third of the hands are played as the plan plays them', () => {
    const analysis = analyze(records);
    expect(analysis.leaks.slice(0, 2).map((leak) => leak.id)).toEqual(['callWeakPair', 'looseCall']);
    for (const id of ['passive', 'limp', 'callDraw', 'callNothing', 'missedReraise'] as const) {
      expect(analysis.leaks.some((leak) => leak.id === id), id).toBe(true);
    }
    expect(analysis.handsNewestFirst.filter((hand) => hand.mistakes === 0).length).toBeGreaterThanOrEqual(8);
  });

  it('gives the study plan a pattern to name: the Big Blind and Small Blind, the river, and loose starts that lead to loose calls', () => {
    const aggregate = buildSessionAggregate(analyze(records), records);
    expect(aggregate.patternTerms).toEqual(expect.arrayContaining(['Small Blind', 'river', 'Big Blind', 'different-suit hands']));
    expect(aggregate.linkedCalls).toBeGreaterThanOrEqual(6);
    const plan = offlineStudyPlan(aggregate);
    expect(plan.summary).toContain('5 of them on the river');
    expect(plan.summary).toContain('the trouble starts with the starting hand');
    expect(plan.steps[1]).toContain('topic "Facing Raise · Big Blind"');
  });

  it('the rule-book coach lesson and both learner questions are built from every demo hand', () => {
    for (const record of records) {
      const facts = buildHandFacts(record, { kind: 'imported', iterations: 300 });
      expect(offlineCoachText(facts).tip, record.id).not.toBe('');
      expect(firstActionQuestion(facts), record.id).not.toBeNull();
      expect(defaultFollowUpQuestion(facts), record.id).not.toBeNull();
      expect(defaultFollowUpQuestion(facts)?.id, record.id).not.toBe(firstActionQuestion(facts)?.id);
    }
  });
});

describe('practice based on completed hands', () => {
  const asPersonal = (index: number) => {
    const record = records[index];
    if (record === undefined) throw new Error(`Missing demo fixture ${String(index)}`);
    return { ...record, id: `qa-personal-${String(index)}` };
  };
  const weakPairs = [asPersonal(1), asPersonal(2), asPersonal(16)];
  const bigBlind = [asPersonal(0), asPersonal(22)];

  it('maps different repeated mistakes to drills that teach the same decision', () => {
    expect(recommendPractice(weakPairs)).toEqual({
      focus: { drill: 'postflop', bucket: 'weakPair', facingBet: true },
      mistake: 'callWeakPair', hands: 3, sampleSize: 3, source: 'personal',
    });
    expect(recommendPractice(bigBlind)).toEqual({
      focus: { drill: 'preflop', bucket: 'facingRaise:bb' },
      mistake: 'looseCall', hands: 2, sampleSize: 2, source: 'personal',
    });
  });

  it('requires distinct hands and keeps the demo out of the personal sample', () => {
    expect(recommendPractice([])).toBeNull();
    expect(recommendPractice([asPersonal(1), asPersonal(1)])).toBeNull();
    expect(recommendPractice([asPersonal(1), ...records])).toBeNull();
    expect(recommendPractice([...bigBlind, ...records])).toEqual(recommendPractice(bigBlind));
    expect(recommendPractice(records)).toMatchObject({ mistake: 'callWeakPair', source: 'demo', sampleSize: 24 });
  });

  it('adapts to the last 50 hands when the latest batch has a different mistake', () => {
    const recent = Array.from({ length: 50 }, (_, index) => ({
      ...asPersonal(index % 2 === 0 ? 0 : 22), id: `qa-recent-${String(index)}`,
    }));
    expect(recommendPractice([...weakPairs, ...recent])).toMatchObject({
      mistake: 'looseCall', source: 'personal', hands: 50, sampleSize: 50,
    });
  });
});
