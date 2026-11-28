import { useState, type ReactElement } from 'react';
import { sessionRng } from '../../app/session';
import { POSITION_NAME, STREET_NAME, choiceLabel, explainQuestion } from '../../text/en';
import { nextQuestion, type PriceQuestion, type Question, type SchemaDrillId } from '../../trainer/drills';
import type { Tone } from '../../ui/primitives';
import { AnswerButtons, DrillLayout, DrillTable, FeltPill, Situation, Verdict, useAnswerKeys, type DrillProps } from './answering';

const CHOICE_TONE: Record<string, Tone> = { raise: 'crimson', bet: 'crimson', call: 'emerald', check: 'emerald' };
/** Schema drills count in plain chips; ten of them stand for one big blind for chip dots. */
const CHIPS_PER_STACK_UNIT = 10;

const BOARD_STREET: Record<number, keyof typeof STREET_NAME> = { 3: 'flop', 4: 'turn', 5: 'river' };

function priceTerms(question: PriceQuestion): string {
  if (question.board.length === 4) return 'One card to come.';
  return question.allIn
    ? 'Opponent is all-in, so you see both remaining cards.'
    : 'Two cards to come, with another street of betting ahead.';
}

const betTitle = (bet: number): string => (bet === 0 ? 'Checked to you' : `Opponent bets ${String(bet)}`);

function MoneyPills({ pot, bet, board }: { pot: number; bet: number; board: number }): ReactElement {
  const street = BOARD_STREET[board];
  return (
    <>
      {street !== undefined && <FeltPill>{STREET_NAME[street]}</FeltPill>}
      <FeltPill chips={pot / CHIPS_PER_STACK_UNIT}>
        <span className="label text-chalk-soft!">Pot</span>
        {String(pot)}
      </FeltPill>
      {bet > 0 && (
        <FeltPill chips={bet / CHIPS_PER_STACK_UNIT}>
          <span className="label text-chalk-soft!">Bet</span>
          {String(bet)}
        </FeltPill>
      )}
    </>
  );
}

/** The felt scene of a question. */
function Scene({ question }: { question: Question }): ReactElement {
  switch (question.drill) {
    case 'preflop':
      return (
        <DrillTable
          pills={
            <>
              <FeltPill>{POSITION_NAME[question.position]}</FeltPill>
              <FeltPill>{STREET_NAME.preflop}</FeltPill>
            </>
          }
          board={[]}
          hands={[{ cards: question.hero }]}
        />
      );
    case 'postflop':
    case 'price':
      return (
        <DrillTable
          pills={<MoneyPills pot={question.pot} bet={question.bet} board={question.board.length} />}
          board={question.board}
          hands={[{ cards: question.hero }]}
        />
      );
    case 'ranking': {
      const street = BOARD_STREET[question.board.length];
      return (
        <DrillTable
          pills={street === undefined ? null : <FeltPill>{STREET_NAME[street]}</FeltPill>}
          board={question.board}
          hands={[
            { label: 'Hand A', cards: question.first },
            { label: 'Hand B', cards: question.second },
          ]}
        />
      );
    }
  }
}

/** The situation beside the scene, in one heading and at most one line. */
function Prompt({ question }: { question: Question }): ReactElement {
  switch (question.drill) {
    case 'preflop':
      return (
        <Situation title={POSITION_NAME[question.position]}>
          <p>{question.situation === 'unopened' ? 'No raise yet.' : 'Facing a raise.'}</p>
        </Situation>
      );
    case 'postflop':
      return <Situation title={betTitle(question.bet)} />;
    case 'price':
      return (
        <Situation title={betTitle(question.bet)}>
          <p>{priceTerms(question)}</p>
        </Situation>
      );
    case 'ranking':
      return <Situation title="Which hand wins?" />;
  }
}

interface SchemaDrillProps extends DrillProps {
  drill: SchemaDrillId;
  facingBet?: boolean;
}

/** Strategy drills generated on the fly. */
export function SchemaDrill({ drill, focus, facingBet, onAnswer }: SchemaDrillProps): ReactElement {
  const [question, setQuestion] = useState<Question>(() => nextQuestion(drill, sessionRng, focus(), facingBet));
  const [round, setRound] = useState(0);
  const [given, setGiven] = useState<number | null>(null);

  const choices: readonly string[] = question.choices;
  const answer = choices.indexOf(question.answer);
  const correct = given === answer;

  const choose = (index: number): void => {
    if (given !== null || choices[index] === undefined) return;
    setGiven(index);
    onAnswer(question.bucket, index === answer);
  };

  const next = (): void => {
    setQuestion(nextQuestion(drill, sessionRng, focus(), facingBet));
    setRound((current) => current + 1);
    setGiven(null);
  };

  useAnswerKeys(given !== null, choose, next);

  return (
    <DrillLayout scene={<Scene key={round} question={question} />}>
      <div key={round} className="animate-settle">
        <Prompt question={question} />
      </div>
      <AnswerButtons
        options={choices.map((choice) => ({ label: choiceLabel(question, choice), tone: CHOICE_TONE[choice] ?? 'ghost' }))}
        given={given}
        answer={answer}
        correct={correct}
        onChoose={choose}
      />
      <Verdict
        verdict={
          given === null
            ? null
            : { correct, title: correct ? 'Correct' : `Best play: ${choiceLabel(question, question.answer)}` }
        }
        onNext={next}
      >
        <p className="mt-2 max-w-[60ch] text-[14.5px] leading-relaxed text-chalk-soft">{explainQuestion(question)}</p>
      </Verdict>
    </DrillLayout>
  );
}
