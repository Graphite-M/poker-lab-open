import { useEffect, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { DecisionFact } from '../coach/facts';
import { pickSolverTransferQuestion, solverTransferCheckId } from '../coach/solverTransfer';
import { gradeChoice, solverMove, type MoveKind, type SolverLibrary, type SolverQuestion } from '../trainer/solver';
import { formatChipsLabel, solverChoiceLabel, solverChoiceNoun, showdownAssumption, showdownShare, solverMoney, solverStory, STREET_NAME } from '../text/en';
import { loadedSolverLibrary, loadSolverLibrary, type LoadFailure } from '../storage/solverLibrary';
import { getCoachChecksSnapshot, recordCoachCheck, subscribeCoachChecks, type CoachCheckEntry } from '../storage/coachChecks';
import { Button } from './primitives';
import { readJson, writeJson } from '../storage/local';
import { DrillTable, FeltPill } from '../tabs/trainer/answering';

function answerIndex(question: SolverQuestion, action: MoveKind | null): number | null {
  if (action === null) return null;
  const index = question.choices.findIndex((choice) => choice.kind === action);
  return index < 0 ? null : index;
}

export function SolverTransferCard({
  library,
  question,
  entry,
  localAction,
  starter = false,
  unsaved,
  onChoose,
}: {
  library: SolverLibrary;
  question: SolverQuestion;
  entry: CoachCheckEntry | null;
  localAction: MoveKind | null;
  starter?: boolean;
  unsaved: boolean;
  onChoose: (action: MoveKind) => void;
}): ReactElement {
  const savedAction = entry?.action ?? null;
  const action = savedAction ?? localAction;
  const chosen = answerIndex(question, action);
  const verdict = chosen === null ? null : gradeChoice(library, question, chosen);
  const selected = chosen === null ? null : question.choices[chosen] ?? null;
  const best = verdict === null ? null : question.choices[solverMove(library, question)] ?? null;

  return (
    <div
      className="solver-question rounded-[12px] border border-hair bg-panel-2 p-3 sm:p-4"
      data-solver-transfer=""
      data-solver-spot={question.id}
      data-solver-street={question.street}
      data-solver-context={question.toCall > 0 ? 'facing-bet' : 'checked-to'}
    >
      <DrillTable
        pills={
          <>
            <FeltPill>{STREET_NAME[question.street]}</FeltPill>
            <FeltPill chips={question.pot / library.bigBlind}>
              <span className="label text-chalk-soft!">{starter ? 'Pot after bet' : 'Pot'}</span>
              {formatChipsLabel(question.pot, library.bigBlind)}
            </FeltPill>
            {question.toCall > 0 && (
              <FeltPill chips={question.toCall / library.bigBlind}>
                <span className="label text-chalk-soft!">To call</span>
                {formatChipsLabel(question.toCall, library.bigBlind)}
              </FeltPill>
            )}
          </>
        }
        board={question.board}
        hands={[{ cards: question.hand }]}
      />
      <div className="mt-3 grid gap-1 text-[14px] leading-snug sm:mt-4 sm:gap-2">
        {!starter && <>
          <p>{solverStory(question, library.bigBlind)}</p>
          <p className="tabular text-chalk">{solverMoney(question, library.bigBlind)}</p>
        </>}
        <p>{showdownAssumption(question)}</p>
        {!starter && <p className="font-semibold text-chalk">Which action would you choose?</p>}
      </div>
      <div role="group" aria-label="Choose your action" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(100px,1fr))]">
        {question.choices.map((choice, index) => (
          <Button
            key={choice.kind}
            className="min-h-[44px]!"
            disabled={entry !== null || localAction !== null}
            data-solver-option={choice.kind}
            aria-pressed={chosen === index}
            onClick={() => onChoose(choice.kind)}
          >
            {solverChoiceLabel(choice, library.bigBlind)}
          </Button>
        ))}
      </div>
      {verdict !== null && selected !== null && best !== null && (
        <div role="status" className="mt-3 grid gap-1 border-t border-hair pt-2 text-[13.5px] text-chalk-soft" data-solver-result="">
          <p data-solver-ev-loss="" className="font-semibold text-chalk">
            {selected.kind === 'call' && best.kind === 'fold'
              ? `Calling costs ${formatChipsLabel(verdict.cost, library.bigBlind)} on average compared with folding against this range.`
              : `Average cost vs. best action: ${formatChipsLabel(verdict.cost, library.bigBlind)}.`}
          </p>
          <p data-solver-first-result="">First try · {verdict.correct ? 'correct.' : 'incorrect.'}</p>
          <p>Best action in this model: {solverChoiceNoun(best, library.bigBlind)}.</p>
          <p>{showdownShare(question)}</p>
          {unsaved && <p role="status" className="text-loss">This check could not be saved in this browser.</p>}
        </div>
      )}
    </div>
  );
}

const LOAD_FAILURE: Readonly<Record<LoadFailure, string>> = {
  unreachable: 'Could not load showdown spots.',
  missing: 'Could not load showdown spots.',
  invalid: 'Could not load showdown spots.',
};

const STARTER_ID = 'sd-river-bet-5-9';
const STARTER_KEY = 'poker-lab:first-river:' + STARTER_ID;
type PracticeProps = { starter: true; focus?: never } | { starter?: false; focus: DecisionFact };

export function SolverTransferPractice({ focus, starter = false }: PracticeProps): ReactElement | null {
  const checks = useSyncCoachChecks();
  const [open, setOpen] = useState(starter);
  const [starterAnswer, setStarterAnswer] = useState<'fold' | 'call' | null>(() => {
    const value = readJson(STARTER_KEY);
    return value === 'fold' || value === 'call' ? value : null;
  });
  const questionPanel = useRef<HTMLDivElement>(null);
  const [library, setLibrary] = useState<SolverLibrary | null>(() => loadedSolverLibrary());
  const [loadError, setLoadError] = useState<LoadFailure | null>(null);
  const [retry, setRetry] = useState(0);
  const [localAttempt, setLocalAttempt] = useState<{ questionId: string; action: MoveKind; unsaved: boolean } | null>(null);

  useEffect(() => {
    if (!open || library !== null) return;
    let current = true;
    void loadSolverLibrary().then(
      (loaded) => {
        if (current) {
          setLibrary(loaded);
          setLoadError(null);
        }
      },
      (error: unknown) => {
        if (current) setLoadError(error instanceof Error && 'failure' in error ? error.failure as LoadFailure : 'unreachable');
      },
    );
    return () => {
      current = false;
    };
  }, [open, library, retry]);

  useEffect(() => {
    if (open && library && !starter) {
      questionPanel.current?.focus({ preventScroll: true });
      questionPanel.current?.scrollIntoView({ block: 'start' });
    }
  }, [open, library, starter]);

  if (focus && (focus.matched || (focus.street !== 'turn' && focus.street !== 'river'))) return null;

  // A learner who already answered the introductory hand gets a fresh transfer test.
  // Keep any existing hand-coach first attempt available in its original exercise.
  const exclude = starterAnswer && !checks.some((row) => row.handId === solverTransferCheckId(STARTER_ID)) ? STARTER_ID : undefined;
  const question = library === null ? null : focus ? pickSolverTransferQuestion(library, focus, exclude) : library.questions.find((item) => item.id === STARTER_ID) ?? null;
  const entry = starter || question === null ? null : checks.find((row) => row.handId === solverTransferCheckId(question.id)) ?? null;
  const localResult = question === null || localAttempt?.questionId !== question.id ? null : localAttempt;
  const street = focus?.street ?? 'river';
  const buttonLabel = library === null
    ? `See a ${street} hand`
    : entry !== null || localResult !== null
      ? `View ${street} result`
      : `Practice a ${street} hand`;
  const choose = (action: MoveKind): void => {
    if (question === null || library === null || entry !== null || localResult !== null) return;
    const index = answerIndex(question, action);
    if (index === null) return;
    if (starter && (action === 'call' || action === 'fold')) {
      const saved = writeJson(STARTER_KEY, action);
      setStarterAnswer(action);
      setLocalAttempt({ questionId: question.id, action, unsaved: !saved });
      return;
    }
    const verdict = gradeChoice(library, question, index);
    const result = recordCoachCheck({
      handId: solverTransferCheckId(question.id),
      at: Date.now(),
      group: 'solver',
      kind: 'answered',
      action,
      correct: verdict.correct,
    });
    const savedEntry = result.entries.find((row) => row.handId === solverTransferCheckId(question.id));
    setLocalAttempt({ questionId: question.id, action: savedEntry?.action ?? action, unsaved: !result.saved });
  };

  return (
    <section className={starter ? '' : 'mt-4'} aria-label="Showdown practice">
      {!starter && <Button className="min-h-[44px]! text-[13px]!" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        {buttonLabel}
      </Button>}
      {open && library === null && loadError === null && <p role="status" className="mt-3 text-[13px] text-chalk-soft">Loading spots…</p>}
      {open && loadError !== null && (
        <div className="mt-3">
          <p role="status" className="text-[13px] text-loss">{LOAD_FAILURE[loadError]}</p>
          <Button className="mt-2 min-h-[36px]! text-[13px]!" onClick={() => {
            setLoadError(null);
            setRetry((value) => value + 1);
          }}>Try again</Button>
        </div>
      )}
      {open && library !== null && question === null && <p role="status" className="mt-3 text-[13px] text-chalk-soft">No matching spot is available.</p>}
      {open && library !== null && question !== null && (
        <div ref={questionPanel} tabIndex={-1} aria-label="Practice decision" className={starter ? '' : 'mt-3 scroll-mt-3'}>
          <SolverTransferCard
            starter={starter}
            library={library}
            question={question}
            entry={entry}
            localAction={localResult?.action ?? (starter ? starterAnswer : null)}
            unsaved={localResult?.unsaved ?? false}
            onChoose={choose}
          />
        </div>
      )}
    </section>
  );
}

function useSyncCoachChecks(): CoachCheckEntry[] {
  return useSyncExternalStore(subscribeCoachChecks, getCoachChecksSnapshot, getCoachChecksSnapshot);
}
