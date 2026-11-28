import { useEffect, useState, type ReactElement } from 'react';
import { sessionRng } from '../../app/session';
import { SolverLibraryError, loadSolverLibrary, loadedSolverLibrary, type LoadFailure } from '../../storage/solverLibrary';
import {
  SOLVER_LOAD_FAILURE,
  SOLVER_SEAT_NAME,
  STREET_NAME,
  formatBb,
  formatChipsLabel,
  solverChoiceLabel,
  solverChoiceNoun,
  solverMoney,
  solverStory,
  showdownAssumption,
  showdownShare,
} from '../../text/en';
import {
  choiceCosts,
  gradeChoice,
  pickSolverQuestion,
  solverMove,
  topicOf,
  type MoveKind,
  type SolverLibrary,
  type SolverQuestion,
} from '../../trainer/solver';
import { Button, type Tone } from '../../ui/primitives';
import { AnswerButtons, DrillLayout, DrillTable, FeltPill, Situation, Verdict, useAnswerKeys, type DrillProps } from './answering';

const MOVE_TONE: Record<MoveKind, Tone> = {
  fold: 'ghost',
  check: 'emerald',
  call: 'emerald',
  bet: 'crimson',
  raise: 'crimson',
  allin: 'crimson',
};

interface BreakdownProps {
  question: SolverQuestion;
  bigBlind: number;
  given: number;
}

function Breakdown({ question, bigBlind, given }: BreakdownProps): ReactElement {
  const costs = choiceCosts(question);
  return (
    <table className="mt-5 w-full text-[13.5px]">
      <thead>
        <tr>
          <th scope="col" className="label pb-2 text-left">Action</th>
          <th scope="col" className="label pb-2 text-right">Avg chips</th>
          <th scope="col" className="label pb-2 text-right">Cost vs best</th>
        </tr>
      </thead>
      <tbody>
        {question.choices.map((choice, index) => (
          <tr key={choice.kind} className={given === index ? 'bg-panel-2 text-chalk' : 'text-chalk-soft'}>
            <th scope="row" className="border-t border-hair py-2 pl-2 text-left font-semibold">{solverChoiceLabel(choice, bigBlind)}</th>
            <td className="border-t border-hair py-2 text-right tabular">{formatChipsLabel(choice.value, bigBlind)}</td>
            <td className="border-t border-hair py-2 pr-2 text-right tabular">{formatChipsLabel(costs[index] ?? 0, bigBlind)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

interface RoundProps extends DrillProps {
  library: SolverLibrary;
}

function SolverRound({ library, focus, onAnswer }: RoundProps): ReactElement {
  const [question, setQuestion] = useState<SolverQuestion>(() => pickSolverQuestion(library, sessionRng, { topic: focus() }));
  const [given, setGiven] = useState<number | null>(null);

  const { bigBlind } = library;
  const verdict = given === null ? null : gradeChoice(library, question, given);
  const best = solverMove(library, question);
  const bestChoice = question.choices[best];

  const choose = (index: number): void => {
    if (given !== null || question.choices[index] === undefined) return;
    setGiven(index);
    onAnswer(topicOf(question), gradeChoice(library, question, index).correct);
  };

  const next = (): void => {
    setQuestion(pickSolverQuestion(library, sessionRng, { topic: focus(), after: question.id }));
    setGiven(null);
  };

  useAnswerKeys(given !== null, choose, next);

  const wrongTitle = bestChoice === undefined ? 'Coach plays differently' : `Coach: ${solverChoiceNoun(bestChoice, bigBlind)}`;

  return (
    <DrillLayout
      scene={
        <DrillTable
          key={question.id}
          pills={
            <>
              <FeltPill>{STREET_NAME[question.street]}</FeltPill>
              <FeltPill chips={question.pot / bigBlind}>
                <span className="label text-chalk-soft!">Pot</span>
                {formatBb(question.pot, bigBlind)}
              </FeltPill>
              {question.toCall > 0 && (
                <FeltPill chips={question.toCall / bigBlind}>
                  <span className="label text-chalk-soft!">To call</span>
                  {formatBb(question.toCall, bigBlind)}
                </FeltPill>
              )}
            </>
          }
          board={question.board}
          hands={[{ cards: question.hand }]}
        />
      }
    >
      <div key={question.id} className="animate-settle">
        <Situation title={SOLVER_SEAT_NAME[question.seat]}>
          <p>{solverStory(question, bigBlind)}</p>
          <p className="tabular text-chalk">{solverMoney(question, bigBlind)}</p>
          <p>{showdownAssumption(question)}</p>
        </Situation>
      </div>
      <AnswerButtons
        options={question.choices.map((choice) => ({ label: solverChoiceLabel(choice, bigBlind), tone: MOVE_TONE[choice.kind] }))}
        given={given}
        answer={best}
        correct={verdict?.correct ?? false}
        onChoose={choose}
      />
      <Verdict verdict={verdict === null ? null : { correct: verdict.correct, title: verdict.correct ? 'Correct' : wrongTitle }} onNext={next}>
        {verdict !== null && given !== null && (
          <>
            <p className="mt-2 max-w-[60ch] text-[14.5px] leading-relaxed text-chalk-soft">
              {!verdict.correct && `Your play loses ~${formatChipsLabel(verdict.cost, bigBlind)} on average. `}
              {showdownShare(question)}
            </p>
            <Breakdown question={question} bigBlind={bigBlind} given={given} />
          </>
        )}
      </Verdict>
    </DrillLayout>
  );
}

type Load = { status: 'loading' } | { status: 'ready'; library: SolverLibrary } | { status: 'failed'; failure: LoadFailure };

function initialLoad(): Load {
  const library = loadedSolverLibrary();
  return library === null ? { status: 'loading' } : { status: 'ready', library };
}

/** Turn and river decisions graded by the expected payoff of the practice model. */
export function SolverDrill({ focus, onAnswer }: DrillProps): ReactElement {
  const [load, setLoad] = useState<Load>(initialLoad);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    loadSolverLibrary().then(
      (library) => {
        if (current) setLoad({ status: 'ready', library });
      },
      (error: unknown) => {
        if (current) setLoad({ status: 'failed', failure: error instanceof SolverLibraryError ? error.failure : 'invalid' });
      },
    );
    return () => {
      current = false;
    };
  }, [attempt]);

  if (load.status === 'ready') return <SolverRound library={load.library} focus={focus} onAnswer={onAnswer} />;
  if (load.status === 'loading') {
    return (
      <p role="status" className="text-[14.5px] text-chalk-soft">
        Loading spots...
      </p>
    );
  }
  return (
    <div role="alert">
      <p className="text-[20px] font-semibold leading-tight tracking-[-0.015em]">Could not load spots</p>
      <p className="mt-1.5 max-w-[60ch] text-[14.5px] text-chalk-soft">{SOLVER_LOAD_FAILURE[load.failure]}</p>
      <Button
        tone="ink"
        className="mt-4"
        onClick={() => {
          setLoad({ status: 'loading' });
          setAttempt((count) => count + 1);
        }}
      >
        Try again
      </Button>
    </div>
  );
}
