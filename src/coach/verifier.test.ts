import { describe, expect, it } from 'vitest';
import { buildHandFacts } from './facts';
import { sampleTableHand } from './sampleHand';
import { allowedFromFacts, checkPlanBindings, checkRuleForAction, readReply, shortenTake, verifyText, checkPattern, type PlanBindings } from './verifier';
import { factLines, offlineCoachText } from './wording';

const facts = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 400 });
const lines = factLines(facts);
const allowed = allowedFromFacts(lines, ['fold']);

const kinds = (text: string): string[] => verifyText([text], allowed).problems.map((problem) => `${problem.kind}:${problem.found}`);

describe('verifier allow-list', () => {
  it('reads the cards, ranks and numbers of the facts', () => {
    expect(allowed.cards.has('7-1')).toBe(true); // 9♥
    expect(allowed.cards.has('7-2')).toBe(true); // 9♦
    expect(allowed.cards.has('11-0')).toBe(true); // K♠ on the flop
    expect(allowed.ranks.has(7)).toBe(true);
    expect(allowed.numbers.has(40)).toBe(true);
  });
});

describe('verifyText', () => {
  it('passes the offline coach text written from the same facts', () => {
    const text = offlineCoachText(facts);
    expect(verifyText([text.headline, text.explanation, text.tip], allowed)).toEqual({ passed: true, problems: [] });
  });

  it('passes a correct paraphrase that copies the numbers', () => {
    const flop = facts.decisions[1];
    expect(flop).toBeDefined();
    const sentence = `On the flop K♠ 7♥ 2♦ your pair of nines faced ${String(flop?.toCallChips)} chips to call at a call price of ${String(flop?.callPricePct)}%, so the plan folds.`;
    expect(kinds(sentence)).toEqual([]);
  });

  it('reads a quoted rule limit as a rule, not as a claim about this hand (a false reject seen live)', () => {
    expect(kinds('On the flop the plan says to call only bets up to a third of the pot with a weak pair.')).toEqual([]);
    expect(kinds('On the flop the plan says to call with a weak pair only up to a third of the pot.')).toEqual([]);
    expect(kinds('On the flop the plan says to call here.')).toEqual(['action:plan says to call']);
  });

  it('needs a pattern named as a whole word in a study plan summary', () => {
    expect(checkPattern('Your latest hands repeat the totals.', ['Late'])).toHaveLength(1);
    expect(checkPattern('Most of them came from a Late seat.', ['Late'])).toEqual([]);
  });

  it('rejects a number that is not in the facts', () => {
    expect(kinds('You had a 73% chance to win.')).toEqual(['number:73%']);
  });

  it('rejects a card that is not in the hand', () => {
    expect(kinds('The A♣ on the turn changed everything.')).toEqual(['card:A♣']);
    expect(kinds('The queen of hearts helped you.')).toEqual(['card:queen of hearts']);
    expect(kinds('The Qh helped you.')).toEqual(['card:Qh']);
  });

  it('rejects a rank that is not in the hand', () => {
    expect(kinds('Your pair of sixes was too weak.')).toEqual(['rank:sixes']);
    expect(kinds('Two 6s are not enough.')).toEqual(['rank:6s']);
  });

  it('does not read counts as ranks', () => {
    expect(kinds('Two pair or better bets, and three of a kind raises.')).toEqual([]);
  });

  it('rejects an action claim that is not the plan', () => {
    expect(kinds('You should have raised here.')).toEqual(['action:should have raised']);
    expect(kinds('You should have folded here.')).toEqual([]);
  });

  it('rejects jargon and the word bot', () => {
    expect(kinds('Your equity was fine but the EV of the call was poor.')).toEqual(['jargon:equity', 'jargon:EV']);
    expect(kinds('The bots noticed.')).toEqual(['jargon:bots']);
    expect(kinds('A 3-bet would be wrong.')).toEqual(['jargon:3-bet']);
  });

  it('treats thousands separators and plain digits as the same number', () => {
    const big = allowedFromFacts(['Pot 1,200 chips.'], []);
    expect(verifyText(['The pot was 1200 chips.'], big).passed).toBe(true);
  });
});

describe('readReply', () => {
  const shape = { fields: { headline: 20, tip: 40 } };

  it('accepts a JSON object with every field', () => {
    expect(readReply('{"headline":"Short","tip":"Fold more."}', shape)).toEqual({
      ok: true,
      values: { headline: 'Short', tip: 'Fold more.' },
      shortened: [],
    });
  });

  it('accepts JSON wrapped in a code fence', () => {
    expect(readReply('```json\n{"headline":"Short","tip":"Fold more."}\n```', shape).ok).toBe(true);
  });

  it('rejects text, missing fields and overlong fields', () => {
    expect(readReply('Here is my answer', shape)).toMatchObject({ ok: false, problem: { kind: 'shape' } });
    expect(readReply('{"headline":"Short"}', shape)).toMatchObject({ ok: false, problem: { found: 'missing tip' } });
    expect(readReply(`{"headline":"${'x'.repeat(30)}","tip":"ok"}`, shape)).toMatchObject({
      ok: false,
      problem: { found: 'headline too long' },
    });
  });
});

describe('shortenTake', () => {
  const limits = { maxChars: 80, maxSentences: 3, maxWordsPerSentence: 6 };

  it('leaves a take within its limits as it is', () => {
    expect(shortenTake(' Fold now. Wait for aces. ', limits)).toBe('Fold now. Wait for aces.');
  });

  it('keeps the first sentences up to the sentence limit', () => {
    expect(shortenTake('One. Two. Three. Four. Five.', limits)).toBe('One. Two. Three.');
  });

  it('keeps the first sentences that fit the character limit', () => {
    const take = 'Folding saves chips here. Folding saves chips again. Folding saves chips once more.';
    expect(shortenTake(take, limits)).toBe('Folding saves chips here. Folding saves chips again.');
  });

  it('stops before a sentence with too many words', () => {
    expect(shortenTake('Fold now. This sentence has far too many words in it. Stop.', limits)).toBe('Fold now.');
  });

  it('gives the take back unchanged when not even its first sentence fits', () => {
    const take = 'This first sentence has far too many words in it. Stop.';
    expect(shortenTake(take, limits)).toBe(take);
  });

  it('is used by readReply for a field that is over its limit, and reports it', () => {
    const shape = { fields: { take: 30 }, shorten: { take: (text: string) => shortenTake(text, { maxChars: 30, maxSentences: 3, maxWordsPerSentence: 8 }) } };
    expect(readReply('{"take":"Fold now. Wait for aces. Then raise them hard."}', shape)).toEqual({
      ok: true,
      values: { take: 'Fold now. Wait for aces.' },
      shortened: ['take'],
    });
    expect(readReply('{"take":"This first sentence has far too many words in it. Stop."}', shape)).toMatchObject({
      ok: false,
      problem: { found: 'take too long' },
    });
  });
});

describe('checkRuleForAction', () => {
  const exampleExplanation = 'The plan advised checking since betting would violate the rule of only calling small bets.';
  const aceKingTake =
    'The decisions on the flop and turn differed from the plan because checking with top pair allowed the opponent to potentially improve and control the pot size. The costliest mistake was on the turn, with approximately 290 chips added to the pot differently from the plan, as a strong hand should aim to increase the pot size. With top pair on the turn, bet to maximize the pot.';

  it('rejects a calling rule given as the reason against a bet when the plan never called (the ace-jack take)', () => {
    expect(checkRuleForAction(exampleExplanation, ['check'])).toEqual([{ kind: 'reason', found: exampleExplanation }]);
  });

  it('rejects a folding rule given as the reason against a raise when the plan never folded', () => {
    expect(checkRuleForAction('Raising there would break the rule of folding weak hands.', ['check', 'bet'])).toHaveLength(1);
  });

  it('accepts the same reason when the plan did call, or fold, in this hand', () => {
    expect(checkRuleForAction(exampleExplanation, ['check', 'call'])).toEqual([]);
    expect(checkRuleForAction('Raising there would break the rule of folding weak hands.', ['fold'])).toEqual([]);
  });

  it('accepts the passing ace-king take and sentences that name a rule without breaking it by a bet', () => {
    expect(checkRuleForAction(aceKingTake, ['bet', 'bet'])).toEqual([]);
    expect(checkRuleForAction('The plan checks here, and the rule of only calling small bets applies to the next round.', ['check'])).toEqual([]);
    expect(checkRuleForAction('Betting top pair for value follows the plan.', ['bet'])).toEqual([]);
  });
});

describe('study plan Practice score binding', () => {
  const bindings: PlanBindings = {
    drills: ['Before Flop', 'After Flop'],
    scores: [
      { drill: 'Before Flop', topic: 'Facing Raise · Big Blind', answered: 1, correct: 1 },
      { drill: 'Before Flop', topic: 'Facing Raise · Under the Gun', answered: 2, correct: 2 },
      { drill: 'After Flop', topic: null, answered: 4, correct: 3 },
    ],
    patterns: [{ drill: 'Before Flop', counts: [3] }, { drill: 'After Flop', counts: [4] }],
    totals: [3, 4],
  };

  it('binds a score to the named topic instead of another topic in the same drill', () => {
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 1 of 1 answers right.', bindings)).toEqual([]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 2 of 2 answers right.', bindings)).toEqual([
      { kind: 'practice', found: '2 of 2 answers right' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Cutoff": 2 of 2 answers right.', bindings)).toEqual([
      { kind: 'practice', found: '2 of 2 answers right' },
    ]);
  });

  it('binds zero answer counts to the named unpractised topic, without making them a score', () => {
    const noAnswers: PlanBindings = {
      ...bindings,
      scores: [
        { drill: 'Before Flop', topic: 'Facing Raise · Big Blind', answered: 0, correct: 0 },
        ...bindings.scores.slice(1),
      ],
    };
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 0 answers.', noAnswers)).toEqual([]);
    expect(checkPlanBindings('Before Flop drill: 0 answers.', noAnswers)).toEqual([
      { kind: 'practice', found: '0 answers' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Under the Gun": 0 answers.', noAnswers)).toEqual([
      { kind: 'practice', found: '0 answers' },
    ]);
    const zeroTopic = noAnswers.scores.find((score) => score.topic === 'Facing Raise · Big Blind');
    if (zeroTopic === undefined) throw new Error('the zero-answer test topic is missing');
    const oneTopic = { ...noAnswers, scores: [zeroTopic] };
    expect(checkPlanBindings('Before Flop drill: 0 answers in this topic.', oneTopic)).toEqual([]);
    expect(checkPlanBindings('Before Flop drill: you answered 0 questions in this topic.', oneTopic)).toEqual([]);
    expect(checkPlanBindings('Before Flop drill: 0 questions in this topic.', oneTopic)).toEqual([
      { kind: 'practice', found: '0 questions' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Cutoff": 0 answers.', oneTopic)).toEqual([
      { kind: 'practice', found: '0 answers' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": you answered 3 practice questions.', oneTopic)).toEqual([
      { kind: 'practice', found: '3 practice questions' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 0 of 0 answers right.', noAnswers)).toEqual([
      { kind: 'practice', found: '0 of 0 answers right' },
    ]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 0 answers and 3 mistakes.', noAnswers)).toEqual([]);
    expect(checkPlanBindings('Before Flop drill, topic "Facing Raise · Big Blind": 0 answers and 2 mistakes.', noAnswers)).toEqual([
      { kind: 'count', found: '2 mistakes' },
    ]);
  });
});
