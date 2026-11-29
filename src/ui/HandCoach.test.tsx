import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { buildHandFacts } from '../coach/facts';
import { firstActionQuestion, followUpQuestion, learningQuestionChoices } from '../coach/learning';
import { fixedSyntheticNanoBatch } from '../coach/nanoBatch';
import { lessonDecision, offlineCoachText } from '../coach/wording';
import { sampleTableHand } from '../coach/sampleHand';
import type { CoachCheckEntry } from '../storage/coachChecks';
import { HAND_SUMMARY_PRIVACY_COPY, HandCloudRetryAction, HandCoach, HandCoachBody } from './HandCoach';
import { CoachShell } from './CoachCard';
import type { CoachAnswer } from '../coach/coach';
import { HandViewer } from '../tabs/analysis/HandViewer';

const facts = buildHandFacts(sampleTableHand(), { kind: 'table', iterations: 200 });

describe('Hand Coach authorship', () => {
  const modelAnswer: CoachAnswer<unknown> = {
    content: {}, source: 'on_device', model: null, latencyMs: 1500, savedAt: null,
    verification: { passed: true, problems: [] }, fallbackReason: null, offlineCause: null, routeNote: null,
  };

  it('identifies who supplied a verified bet and who calculated the answer, including on reopening', () => {
    const saved = renderToStaticMarkup(<CoachShell title="Hand Coach" answer={{ ...modelAnswer, savedAt: 42 }} thinking={false} sent="focus" generatedBetChips={31} />);
    expect(saved).toContain('Saved Gemini bet: 31 chips. Poker Lab calculated the answer.');
    const fresh = renderToStaticMarkup(<CoachShell title="Hand Coach" answer={modelAnswer} thinking={false} sent="focus" generatedBetChips={31} />);
    expect(fresh).toContain('Gemini set the bet to 31 chips. Poker Lab calculated the answer.');
    expect(saved).toContain('saved');
    const catalog = renderToStaticMarkup(<CoachShell title="Hand Coach" answer={modelAnswer} thinking={false} sent="focus" />);
    expect(catalog).toContain('Gemini selected the follow-up.');
    expect(catalog).not.toContain('Gemini set the bet');
  });

  it('never credits an offline or rejected answer with proposing a bet', () => {
    const offline = renderToStaticMarkup(<CoachShell title="Hand Coach" answer={{ ...modelAnswer, source: 'offline' }} thinking={false} sent="focus" generatedBetChips={31} />);
    expect(offline).not.toContain('Gemini set the bet');
    const rejected = renderToStaticMarkup(<CoachShell title="Hand Coach" answer={{ ...modelAnswer, verification: { passed: false, problems: [] } }} thinking={false} sent="focus" generatedBetChips={31} />);
    expect(rejected).not.toContain('Gemini set the bet');
  });
});

describe('Hand Coach cloud summary disclosure', () => {
  it('names the included hand details and omitted identifiers without calling the summary anonymous', () => {
    expect(HAND_SUMMARY_PRIVACY_COPY).toContain('your cards, the focus round and board');
    expect(HAND_SUMMARY_PRIVACY_COPY).toContain('Player names, hand IDs, action history and timestamps stay on this device.');
    expect(HAND_SUMMARY_PRIVACY_COPY).toContain('cards and amounts may still identify a hand.');
    expect(HAND_SUMMARY_PRIVACY_COPY).not.toMatch(/anonymous/u);
  });

  it('puts the exact focus back in view before the player chooses to send it again', () => {
    const markup = renderToStaticMarkup(
      <HandCloudRetryAction
        offer={{ kind: 'retryCloud', lines: ['Your cards: A♠ 4♦.', 'Focus: river call.'] }}
        onAccept={() => undefined}
      />,
    );

    expect(markup).toContain('Send hand details again');
    expect(markup).toContain('data-cloud-retry=""');
    expect(markup).toContain('<details open="" class=');
    expect(markup).toContain('The cloud receives your cards, the focus round and board');
    expect(markup).toContain('Your cards: A♠ 4♦.');
    expect(markup).toContain('Focus: river call.');
  });
});

describe('Hand Coach first attempt', () => {
  it('waits for the hand facts before reporting that there is no decision', () => {
    const markup = renderToStaticMarkup(<HandCoach request={{ key: 'waiting-for-facts', build: () => facts }} />);
    expect(markup).toContain('aria-busy="true"');
    expect(markup).not.toContain('No decision is available');
  });

  it('labels a wrong first action as the learner action and shows the actual plan action', () => {
    const firstCheck = firstActionQuestion(facts);
    if (firstCheck === null) throw new Error('test hand has no first check');
    const entry: CoachCheckEntry = {
      handId: 'render-only',
      at: 1,
      group: 'table',
      kind: 'answered',
      action: firstCheck.answer === 'fold' ? 'call' : 'fold',
      correct: false,
    };
    const markup = renderToStaticMarkup(
      <HandCoachBody
        text={offlineCoachText(facts)}
        focus={facts.decisions.find((decision) => decision.step === firstCheck.step) ?? null}
        kind="table"
        firstEntry={entry}
        firstCheck={firstCheck}
        followUp={null}
        followUpAnswer={null}
        unsaved={false}
      />,
    );
    const learner = firstCheck.options.find((option) => option.value === entry.action)?.label;
    const plan = firstCheck.options.find((option) => option.value === firstCheck.answer)?.label;
    expect(markup).toContain(`You chose ${learner}; the plan chose ${plan}.`);
    expect(markup).not.toContain(`the plan chose ${learner}.`);
  });

  it('keeps the first result visible in this review if browser storage rejects it', () => {
    const firstCheck = firstActionQuestion(facts);
    if (firstCheck === null) throw new Error('test hand has no first check');
    const entry: CoachCheckEntry = {
      handId: 'render-only-unsaved',
      at: 1,
      group: 'table',
      kind: 'answered',
      action: firstCheck.answer === 'fold' ? 'call' : 'fold',
      correct: false,
    };
    const markup = renderToStaticMarkup(
      <HandCoachBody
        text={offlineCoachText(facts)}
        focus={facts.decisions.find((decision) => decision.step === firstCheck.step) ?? null}
        kind="table"
        firstEntry={entry}
        firstCheck={firstCheck}
        followUp={null}
        followUpAnswer={null}
        unsaved
      />,
    );
    expect(markup).toContain('This check could not be saved in this browser.');
    expect(markup).toContain('First try · incorrect.');
  });

  it('keeps the river lesson, numbers, and showdown practice together before a call-price follow-up', () => {
    const hand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === 'Jack-four')?.record;
    if (hand === undefined) throw new Error('the fixed Jack-four hand is missing');
    const handFacts = buildHandFacts(hand, { kind: 'imported' });
    const focus = lessonDecision(handFacts);
    if (focus === null || focus.street !== 'river') throw new Error('the fixed Jack-four lesson is not on the river');
    const priceChoice = learningQuestionChoices(handFacts).find((choice) => choice.kind === 'callPrice');
    if (priceChoice === undefined) throw new Error('the fixed Jack-four hand has no call-price follow-up');
    const followUp = followUpQuestion(handFacts, priceChoice.id);
    if (followUp === null) throw new Error('the fixed Jack-four call-price follow-up is unavailable');
    const text = { ...offlineCoachText(handFacts), explanation: 'The action reached the river.\nThe final bet created the call decision.' };
    const markup = renderToStaticMarkup(
      <HandCoachBody
        text={text}
        focus={focus}
        kind="imported"
        firstEntry={null}
        firstCheck={null}
        followUp={followUp}
        followUpAnswer={null}
        unsaved={false}
      />,
    );
    const tipPosition = markup.indexOf('data-coach-lesson');
    const numbersPosition = markup.indexOf('data-key-numbers="river"');
    const practicePosition = markup.indexOf('aria-label="Showdown practice"');
    const followUpPosition = markup.indexOf('data-follow-up-question');

    expect(markup).toContain('data-primary-lesson');
    expect(tipPosition).toBeGreaterThanOrEqual(0);
    expect(tipPosition).toBeLessThan(numbersPosition);
    expect(numbersPosition).toBeLessThan(practicePosition);
    expect(practicePosition).toBeLessThan(followUpPosition);
    expect(markup).toContain('<details data-decision-breakdown=""');
    expect(markup).toContain('<summary class="cursor-pointer font-semibold text-chalk">Decision breakdown</summary>');
    expect(markup).not.toContain('open=""');
    expect(markup).toContain('The action reached the river.');
    expect(markup).toContain('The final bet created the call decision.');
    expect(markup).toContain('Follow-up · call price');
    expect(markup).toContain('what share of the final pot makes this call break even?');
    expect(markup).toMatch(/pot before your call \d+ chips, \d+ chips to call/);
    expect(markup).toContain('one third of the pot before the bet');
  });

  it('shows natural names for each existing follow-up kind, including river price', () => {
    const riverHand = fixedSyntheticNanoBatch().find((candidate) => candidate.label === 'King-eight')?.record;
    if (riverHand === undefined) throw new Error('the fixed King-eight hand is missing');
    const riverFacts = buildHandFacts(riverHand, { kind: 'imported', iterations: 2_000 });
    const examples = [
      { facts, kind: 'reason' as const, label: 'reason' },
      { facts, kind: 'callPrice' as const, label: 'call price' },
      { facts, kind: 'oddsBasis' as const, label: 'opponent hands' },
      { facts: riverFacts, kind: 'riverPrice' as const, label: 'river price' },
    ];

    for (const example of examples) {
      const choice = learningQuestionChoices(example.facts).find((candidate) => candidate.kind === example.kind);
      if (choice === undefined) throw new Error(`the ${example.kind} follow-up is missing`);
      const question = followUpQuestion(example.facts, choice.id);
      const focus = example.facts.decisions.find((decision) => decision.step === choice.step) ?? null;
      if (question === null) throw new Error(`the ${example.kind} follow-up could not be built`);
      const markup = renderToStaticMarkup(
        <HandCoachBody
          text={offlineCoachText(example.facts)}
          focus={focus}
          kind={example.facts.kind}
          firstEntry={null}
          firstCheck={null}
          followUp={question}
          followUpAnswer={null}
          unsaved={false}
        />,
      );
      expect(markup).toContain(`Follow-up · ${example.label}`);
      expect(markup).not.toContain('Follow-up · riverPrice');
    }
  });

  it('keeps a one-paragraph explanation visible without a disclosure', () => {
    const markup = renderToStaticMarkup(
      <HandCoachBody
        text={{ headline: 'A river lesson', explanation: 'This hand ended with a river decision.', tip: 'Fold a weak pair to a large bet.', questionId: null }}
        focus={null}
        kind="table"
        firstEntry={null}
        firstCheck={null}
        followUp={null}
        followUpAnswer={null}
        unsaved={false}
      />,
    );

    expect(markup).toContain('This hand ended with a river decision.');
    expect(markup).not.toContain('data-decision-breakdown');
    expect(markup).toContain('data-coach-lesson');
  });

  it('does not render the replay timeline or plan labels before Review hand is chosen', () => {
    const markup = renderToStaticMarkup(<HandViewer record={sampleTableHand()} onClose={() => undefined} />);
    expect(markup).toContain('Hand Replay');
    expect(markup).not.toContain('Your Decisions');
    expect(markup).not.toContain('Plan:');
    expect(markup).not.toContain('Played:');
    expect(markup).not.toContain('data-primary-lesson');
    expect(markup).not.toContain('data-key-numbers');
    expect(markup).not.toContain('Showdown practice');
  });
});
