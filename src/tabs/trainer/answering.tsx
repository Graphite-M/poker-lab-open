import { Check, X } from 'lucide-react';
import { useEffect, useEffectEvent, type ReactElement, type ReactNode } from 'react';
import type { Card } from '../../core/cards';
import { ChipStack } from '../../ui/ChipStack';
import { BoardSlots, CardFan } from '../../ui/PlayingCard';
import { FeltScene, type Tone } from '../../ui/primitives';

/** Props shared by every trainer drill module. */
export interface DrillProps {
  /** Optional topic bucket to focus on for the next question. */
  focus: () => string | undefined;
  onAnswer: (topic: string, correct: boolean) => void;
}

/**
 * Number keys pick an answer; once answered, Enter advances to the next spot.
 * A focused button already reacts to Enter on its own.
 */
export function useAnswerKeys(answered: boolean, choose: (index: number) => void, next: () => void): void {
  const onKey = useEffectEvent((event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (answered) {
      if (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)) next();
      return;
    }
    const index = Number(event.key) - 1;
    if (Number.isInteger(index) && index >= 0) choose(index);
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      onKey(event);
    };
    window.addEventListener('keydown', listener);
    return () => {
      window.removeEventListener('keydown', listener);
    };
  }, []);
}

/* ─────────────────────────── layout ─────────────────────────── */

interface DrillLayoutProps {
  /** The felt scene on the left. */
  scene: ReactNode;
  /** The situation, answer options, and verdict on the right. */
  children: ReactNode;
}

/** Two balanced columns: the table scene on felt, and the decision panel beside it. */
export function DrillLayout({ scene, children }: DrillLayoutProps): ReactElement {
  return (
    <div className="grid items-start gap-x-8 gap-y-3 sm:gap-y-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-6">{scene}</div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

/** A dark pill resting on the felt: position, street, or pot/bet amount. */
export function FeltPill({ children, chips }: { children: ReactNode; chips?: number }): ReactElement {
  return (
    <span className="tabular inline-flex h-[28px] items-center gap-2 rounded-full border border-white/[0.12] bg-[#0F1114]/75 px-3 text-[12.5px] font-semibold text-chalk shadow-[0_3px_8px_rgba(0,0,0,.4)] backdrop-blur-xs">
      {chips !== undefined && chips > 0 && <ChipStack bigBlinds={chips} />}
      {children}
    </span>
  );
}

interface DrillTableProps {
  /** Status pills along the top edge of the felt. */
  pills: ReactNode;
  /** Community cards; hidden when empty. */
  board: readonly Card[];
  hands: readonly { label?: string; cards: readonly Card[] }[];
}

/** A framed felt scene: pills at the top, board cards in the center, and hole cards below. */
export function DrillTable({ pills, board, hands }: DrillTableProps): ReactElement {
  return (
    <FeltScene className="practice-felt">
      <div className="flex flex-col items-center justify-between gap-2 px-2 py-2 sm:min-h-[380px] sm:gap-7 sm:px-6 sm:pb-6 sm:pt-4">
        <div className="flex w-full flex-wrap items-center gap-1 sm:gap-2">{pills}</div>
        <BoardSlots cards={board} size="md" />
        <div className="flex flex-wrap items-end justify-center gap-x-10 gap-y-4">
          {hands.map((hand, index) => (
            <div key={hand.label ?? index} className="flex flex-col items-center gap-2.5">
              <CardFan cards={hand.cards} size="lg" />
              {hand.label !== undefined && <span className="label text-chalk-soft!">{hand.label}</span>}
            </div>
          ))}
        </div>
      </div>
    </FeltScene>
  );
}

/** Spot heading with optional concise action summary. */
export function Situation({ title, children }: { title: string; children?: ReactNode }): ReactElement {
  return (
    <div className="mb-2 sm:mb-5">
      <p className="text-[20px] font-semibold leading-tight tracking-[-0.015em] text-chalk">{title}</p>
      {children !== undefined && <div className="mt-2 max-w-[60ch] space-y-1 text-[14.5px] leading-relaxed text-chalk-soft">{children}</div>}
    </div>
  );
}

/* ─────────────────────────── choices ─────────────────────────── */

export interface AnswerOption {
  label: string;
  tone: Tone;
}

const ACT_TONE: Record<Tone, string> = {
  crimson: 'act-crimson',
  emerald: 'act-emerald',
  ink: 'act-ghost',
  quiet: 'act-ghost',
  ghost: 'act-ghost',
};

interface AnswerButtonsProps {
  options: readonly AnswerOption[];
  /** Selected option index, or null while unanswered. */
  given: number | null;
  /** Index of the correct option once answered. */
  answer: number;
  correct: boolean;
  onChoose: (index: number) => void;
}

/** Full-width action choices; highlights the correct choice in emerald after answering. */
export function AnswerButtons({ options, given, answer, correct, onChoose }: AnswerButtonsProps): ReactElement {
  const answered = given !== null;
  return (
    <div className="flex flex-col gap-2.5">
      {options.map((option, index) => {
        const picked = given === index;
        const isAnswer = answered && index === answer;
        const isMistake = picked && !correct;
        const faded = answered && !isAnswer && !picked;
        return (
          <button
            key={option.label}
            type="button"
            aria-disabled={answered}
            aria-keyshortcuts={String(index + 1)}
            onClick={() => {
              onChoose(index);
            }}
            className={`act ${ACT_TONE[option.tone]} tabular w-full ${isAnswer ? 'ring-2 ring-emerald!' : ''} ${isMistake ? 'opacity-75' : ''} ${faded ? 'opacity-30' : ''} ${answered ? 'cursor-default' : ''}`}
          >
            <kbd
              aria-hidden="true"
              className="absolute left-3.5 top-1/2 flex h-5 min-w-5 -translate-y-1/2 items-center justify-center rounded-[5px] border border-current/25 px-1 font-sans text-[11px] font-semibold opacity-65"
            >
              {index + 1}
            </kbd>
            {(isAnswer || (picked && correct)) && <Check size={16} strokeWidth={2.5} aria-hidden="true" />}
            {isMistake && <X size={16} strokeWidth={2.5} aria-hidden="true" />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface VerdictProps {
  /** Null while the question is open. */
  verdict: { correct: boolean; title: string } | null;
  onNext: () => void;
  children: ReactNode;
}

/** Post-answer feedback and Next button. */
export function Verdict({ verdict, onNext, children }: VerdictProps): ReactElement {
  return (
    <div aria-live="polite" className="mt-6">
      {verdict !== null && (
        <div className="animate-settle border-t border-hair pt-5">
          <p className={`${verdict.correct ? 'text-gain' : 'text-loss'} flex items-center gap-2 text-[19px] font-semibold leading-tight tracking-[-0.015em]`}>
            {verdict.correct ? <Check size={20} strokeWidth={2.5} aria-hidden="true" /> : <X size={20} strokeWidth={2.5} aria-hidden="true" />}
            {verdict.title}
          </p>
          {children}
          <button type="button" autoFocus onClick={onNext} className="act act-emerald mt-5 w-full">
            Next
          </button>
        </div>
      )}
    </div>
  );
}
