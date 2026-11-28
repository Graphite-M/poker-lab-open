import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildHandFacts } from './facts';
import { fixedSyntheticNanoBatch } from './nanoBatch';
import { pickSolverTransferQuestion, solverTransferCheckId } from './solverTransfer';
import { gradeChoice, parseSolverLibrary } from '../trainer/solver';
import { cardsSymbol, showdownShare } from '../text/en';
import { lessonDecision } from './wording';
import { HandCoachBody } from '../ui/HandCoach';
import { SolverTransferCard } from '../ui/SolverTransferPractice';

const library = parseSolverLibrary(JSON.parse(readFileSync('public/showdown-drills.json', 'utf8')) as unknown);

function jackFourFocus() {
  const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === 'Jack-four')?.record;
  if (hand === undefined) throw new Error('the fixed Jack-four hand is missing');
  const facts = buildHandFacts(hand, { kind: 'imported' });
  const focus = lessonDecision(facts);
  if (focus === null) throw new Error('the fixed Jack-four hand has no lesson');
  return focus;
}

describe('solver transfer after a hand review', () => {
  it('selects a stable solver river faced bet on a different board for Jack-four', () => {
    const focus = jackFourFocus();
    const first = pickSolverTransferQuestion(library, focus);
    const second = pickSolverTransferQuestion(library, focus);
    if (first === null) throw new Error('no river spot matched the Jack-four lesson');

    expect(focus.street).toBe('river');
    expect(focus.toCallChips).toBeGreaterThan(0);
    expect(first).toEqual(second);
    expect(first.id).toBe('sd-river-bet-5-9');
    expect(first.street).toBe('river');
    expect(first.toCall).toBeGreaterThan(0);
    expect(first.history.some((step) => step.street === 'river' && ['bet', 'raise', 'allin'].includes(step.kind))).toBe(true);
    expect(cardsSymbol(first.board)).not.toBe(focus.board);
    expect(first.choices.length).toBeGreaterThanOrEqual(2);
  });

  it('matches a checked-to lesson only to another checked-to solver spot', () => {
    const focus = { ...jackFourFocus(), toCallChips: 0 };
    const question = pickSolverTransferQuestion(library, focus);
    if (question === null) throw new Error('no checked-to river spot was found');

    expect(question.street).toBe(focus.street);
    expect(question.toCall).toBe(0);
    expect(showdownShare(question)).toMatch(/^Expected share of the pot if you check: \d+%\.$/);
    expect(question.history.some((step) => step.street === question.street && ['bet', 'raise', 'allin'].includes(step.kind))).toBe(false);
  });

  it('treats the same flop cards as the same board when their order changes', () => {
    const focus = jackFourFocus();
    const sourceCards = focus.board.split(' ');
    const [first, second, ...rest] = sourceCards;
    if (first === undefined || second === undefined) throw new Error('the source hand has no flop');
    const reorderedFocus = { ...focus, board: [second, first, ...rest].join(' ') };
    const question = pickSolverTransferQuestion(library, reorderedFocus);
    if (question === null) throw new Error('no independent river spot was found');

    expect(cardsSymbol(question.board.slice(0, 3)).split(' ').sort()).not.toEqual(sourceCards.slice(0, 3).sort());
  });

  it('renders the public spot and answer options without showing the answer or EV first', () => {
    const focus = jackFourFocus();
    const question = pickSolverTransferQuestion(library, focus);
    if (question === null) throw new Error('no river spot matched the Jack-four lesson');

    const markup = renderToStaticMarkup(
      <SolverTransferCard
        library={library}
        question={question}
        entry={null}
        localAction={null}
        unsaved={false}
        onChoose={() => undefined}
      />,
    );

    expect(markup).toContain(`data-solver-spot="${question.id}"`);
    expect(markup).toContain('data-solver-context="facing-bet"');
    expect(markup).toContain('On the river,');
    expect(markup).not.toContain('On the turn,');
    for (const choice of question.choices) expect(markup).toContain(`data-solver-option="${choice.kind}"`);
    expect(markup).not.toContain('data-solver-result');
    expect(markup).not.toContain('Best action in this model:');
    expect(markup).not.toContain('EV loss:');
  });

  it('offers the practice button in the ordinary revealed river lesson', () => {
    const markup = renderToStaticMarkup(
      <HandCoachBody
        text={{ headline: 'A river lesson', explanation: 'Review the decision.', tip: 'Compare the call price.', questionId: null }}
        focus={jackFourFocus()}
        kind="imported"
        firstEntry={null}
        firstCheck={null}
        followUp={null}
        followUpAnswer={null}
        unsaved={false}
      />,
    );

    expect(markup).toContain('aria-label="Showdown practice"');
    expect(markup).toContain('See a river hand');
  });

  it('shows the stored first choice and EV loss when the same spot is opened again', () => {
    const question = pickSolverTransferQuestion(library, jackFourFocus());
    if (question === null) throw new Error('no river spot matched the Jack-four lesson');
    const index = question.choices.findIndex((_, choiceIndex) => !gradeChoice(library, question, choiceIndex).correct);
    const choice = question.choices[index];
    if (choice === undefined) throw new Error('the test spot has no incorrect solver choice');
    const entry = {
      handId: solverTransferCheckId(question.id),
      at: 1,
      group: 'solver' as const,
      kind: 'answered' as const,
      action: choice.kind,
      correct: false,
    };

    const markup = renderToStaticMarkup(
      <SolverTransferCard library={library} question={question} entry={entry} localAction={null} unsaved={false} onChoose={() => undefined} />,
    );

    expect(markup).toContain('data-solver-first-result');
    expect(markup).toContain('First try · incorrect.');
    expect(markup).toContain('data-solver-ev-loss');
    expect(markup).toContain('disabled');
  });

  it('shows the checked call cost for the fixed J4 river transfer spot', () => {
    const question = pickSolverTransferQuestion(library, jackFourFocus());
    if (question === null) throw new Error('no river spot matched the Jack-four lesson');
    const call = question.choices.find((choice) => choice.kind === 'call');
    if (call === undefined) throw new Error('the fixed river spot has no call choice');
    const verdict = gradeChoice(library, question, question.choices.indexOf(call));
    const entry = {
      handId: solverTransferCheckId(question.id),
      at: 1,
      group: 'solver' as const,
      kind: 'answered' as const,
      action: 'call' as const,
      correct: verdict.correct,
    };

    const markup = renderToStaticMarkup(
      <SolverTransferCard library={library} question={question} entry={entry} localAction={null} unsaved={false} onChoose={() => undefined} />,
    );

    expect(question.id).toBe('sd-river-bet-5-9');
    const second = pickSolverTransferQuestion(library, jackFourFocus(), question.id);
    expect(second).not.toBeNull();
    expect(second?.id).not.toBe(question.id);
    expect(second?.board).not.toEqual(question.board);
    expect(verdict.cost).toBeCloseTo(16.01, 2);
    expect(markup).toContain('Best action in this model: fold.');
    expect(markup).toContain('Calling costs 16 chips on average compared with folding against this range.');
    expect(markup).toContain('Expected share of the pot if you call: 13%.');
  });

  it('stores only the public solver question identifier for its first try', () => {
    const question = pickSolverTransferQuestion(library, jackFourFocus());
    if (question === null) throw new Error('no river spot matched the Jack-four lesson');

    expect(solverTransferCheckId(question.id)).toBe(`solver-spot:${question.id}`);
    expect(solverTransferCheckId(question.id)).not.toContain('demo-');
  });
});
