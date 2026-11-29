import { CloudUpload, MessageSquareText } from 'lucide-react';
import { useState, useSyncExternalStore, type ReactElement } from 'react';
import type { DecisionFact, HandKind } from '../coach/facts';
import { coachRuntime } from '../coach/runtime';
import { useHandCoach, type CoachOffer, type HandCoachRequest } from '../coach/useHandCoach';
import { keyNumbers, type CoachText } from '../coach/wording';
import type { LearningQuestionView } from '../coach/learning';
import { CoachShell } from './CoachCard';
import { InfoTip } from './InfoTip';
import { Button } from './primitives';
import { coachCheckGroup, getCoachChecksSnapshot, recordCoachCheck, subscribeCoachChecks, type CoachCheckEntry } from '../storage/coachChecks';
import { SolverTransferPractice } from './SolverTransferPractice';

const isOnline = (): boolean => (typeof navigator === 'undefined' ? true : navigator.onLine);

export const HAND_SUMMARY_PRIVACY_COPY =
  'The cloud receives your cards, the focus round and board, your seat before the flop or your hand after it, the pot and the call amount. The task includes either the question choices or the allowed range for a new river bet. Player names, hand IDs, action history and timestamps stay on this device. The cards and amounts may still identify a hand.';

const FOLLOW_UP_LABEL: Readonly<Record<LearningQuestionView['kind'], string>> = {
  action: 'action',
  reason: 'reason',
  callPrice: 'call price',
  oddsBasis: 'opponent hands',
  riverPrice: 'river price',
};

/** One tap sends this hand's focus details to the cloud; the exact lines are one click away. */
export function HandCloudRetryAction({
  offer,
  onAccept,
}: {
  offer: Extract<CoachOffer, { kind: 'sendSummary' | 'retryCloud' }>;
  onAccept: () => void;
}): ReactElement | null {
  return (
    <div data-coach-offer={offer.kind} className="mt-3 grid gap-2">
      <div>
        <Button className="min-h-[34px]! text-[13px]!" data-cloud-retry={offer.kind === 'retryCloud' ? '' : undefined} onClick={onAccept}>
          <CloudUpload size={14} aria-hidden="true" />
          {offer.kind === 'retryCloud' ? 'Send hand details again' : 'Send hand details to the cloud'}
        </Button>
      </div>
      <details open={offer.kind === 'retryCloud'} className="rounded-[10px] border border-hair bg-panel-2 px-4 py-2.5 text-[13px]">
        <summary className="cursor-pointer font-semibold text-chalk">What is sent</summary>
        <p className="mt-2 text-chalk-soft">{HAND_SUMMARY_PRIVACY_COPY}</p>
        <ul className="mt-2 grid gap-1 text-chalk-soft">
          {offer.lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function SendSummaryOffer({
  offer,
  onAccept,
}: {
  offer: Extract<CoachOffer, { kind: 'sendSummary' | 'retryCloud' }>;
  onAccept: () => void;
}): ReactElement | null {
  const runtime = useSyncExternalStore(coachRuntime.subscribe, coachRuntime.getView);
  if (runtime.firebase !== 'ready' || !isOnline()) return null;
  return <HandCloudRetryAction offer={offer} onAccept={onAccept} />;
}

/** The numbers behind the explained decision, labelled with its round, each with a one-sentence meaning that uses them. */
function KeyNumbers({ fact, kind }: { fact: DecisionFact; kind: HandKind }): ReactElement {
  const view = keyNumbers(fact, kind);
  const item = 'inline-flex items-center gap-0.5 rounded-full border border-hair-2 bg-panel-2 py-0.5 pl-2.5 pr-1 text-[12.5px] font-semibold text-chalk-soft';
  return (
    <div className="mt-3">
      <ul aria-label={`Key numbers, ${view.street}`} data-key-numbers={fact.street} className="flex flex-wrap items-center gap-2">
        <li className="label text-chalk-mute">{view.street}</li>
        {view.numbers.map((number) => (
          <li key={number.kind} data-key-number={number.kind} className={item}>
            <span className="tabular">{number.label}</span>
            <InfoTip term={number.term}>{number.help}</InfoTip>
          </li>
        ))}
      </ul>
      {view.caveat !== null && (
        <p data-key-caveat="" className="mt-2 text-[13px] leading-relaxed text-chalk-soft">
          {view.caveat}
        </p>
      )}
    </div>
  );
}

/** The coach's explanation of one finished hand. */
function QuestionChoices({
  question,
  onChoose,
}: {
  question: LearningQuestionView;
  onChoose: (choice: string) => void;
}): ReactElement {
  return (
    <div role="group" aria-label={question.prompt} className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
      {question.options.map((option) => (
        <Button key={option.value} className="min-h-[40px]!" onClick={() => onChoose(option.value)}>
          {option.label}
        </Button>
      ))}
    </div>
  );
}

export function HandCoachBody({
  text,
  focus,
  kind,
  firstEntry,
  firstCheck,
  followUp,
  followUpAnswer,
  unsaved,
}: {
  text: CoachText;
  focus: DecisionFact | null;
  kind: HandKind;
  firstEntry: CoachCheckEntry | null;
  firstCheck: LearningQuestionView | null;
  followUp: LearningQuestionView | null;
  followUpAnswer: string | null;
  unsaved: boolean;
}): ReactElement {
  const explanation = text.explanation.split('\n').filter((paragraph) => paragraph.length > 0);
  return (
    <>
      {firstEntry !== null && (
        <p data-first-check-result="" className="mt-3 text-[13px] text-chalk-soft">
          {firstEntry.kind === 'skipped'
            ? 'First check skipped.'
            : firstEntry.correct === true
              ? 'First try · correct.'
              : `First try · incorrect.${firstCheck === null ? '' : ` You chose ${firstCheck.options.find((option) => option.value === firstEntry.action)?.label ?? firstEntry.action ?? 'unknown'}; the plan chose ${firstCheck.options.find((option) => option.value === firstCheck.answer)?.label ?? firstCheck.answer}.`}`}
        </p>
      )}
      {unsaved && <p role="status" className="mt-2 text-[12.5px] text-loss">This check could not be saved in this browser.</p>}
      <section data-primary-lesson="" className="mt-3">
        <div className="grid gap-2 text-[14.5px] leading-relaxed">
          <p className="font-semibold text-chalk">{text.headline}</p>
          <p data-coach-lesson="" className="font-semibold text-chalk">{text.tip}</p>
        </div>
        {focus !== null && <KeyNumbers fact={focus} kind={kind} />}
        {focus !== null && <SolverTransferPractice focus={focus} />}
        {explanation.length > 1 ? (
          <details data-decision-breakdown="" className="mt-3 rounded-[10px] border border-hair bg-panel-2 px-3 py-2.5 text-[13.5px]">
            <summary className="cursor-pointer font-semibold text-chalk">Decision breakdown</summary>
            <div className="mt-2 grid gap-2 text-chalk-soft">
              {explanation.map((paragraph, index) => (
                <p key={`${String(index)}:${paragraph.slice(0, 24)}`}>{paragraph}</p>
              ))}
            </div>
          </details>
        ) : explanation.map((paragraph, index) => (
          <p key={`${String(index)}:${paragraph.slice(0, 24)}`} className="mt-3 text-[14px] leading-relaxed text-chalk-soft">
            {paragraph}
          </p>
        ))}
      </section>
      {followUp !== null && (
        <div data-follow-up-question="" className="mt-4 rounded-[10px] border border-hair bg-panel-2 px-4 py-3">
          <p className="label text-chalk-mute">
            Follow-up · {FOLLOW_UP_LABEL[followUp.kind]}
          </p>
          <p className="mt-2 text-[13.5px] text-chalk-soft">{followUp.context}</p>
          <p className="mt-2 text-[14px] font-semibold text-chalk">{followUp.prompt}</p>
          {followUpAnswer !== null && (
            <p className="mt-2 text-[13px] text-chalk-soft">
              {followUpAnswer === followUp.answer ? 'Correct.' : `The answer is ${followUp.options.find((option) => option.value === followUp.answer)?.label ?? followUp.answer}.`}{' '}
              {followUp.explanation}
            </p>
          )}
        </div>
      )}
    </>
  );
}

export function HandCoach({
  request,
  onReviewReady,
}: {
  request: HandCoachRequest | null;
  onReviewReady?: () => void;
}): ReactElement | null {
  const { state, accept } = useHandCoach(request);
  const checks = useSyncExternalStore(subscribeCoachChecks, getCoachChecksSnapshot, getCoachChecksSnapshot);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);
  const [lastFollowUp, setLastFollowUp] = useState<{ hand: string; question: string; prompt: string; choice: string } | null>(null);
  const [unsavedKeys, setUnsavedKeys] = useState<string[]>([]);
  const [unsavedEntries, setUnsavedEntries] = useState<CoachCheckEntry[]>([]);
  if (state.status === 'idle') return null;
  const answer = state.status === 'answered' ? state.answer : null;
  const offer = state.status === 'answered' ? state.offer : null;
  const generatedBetChips = answer?.content.betChips ?? undefined;
  const draft = state.status === 'thinking' ? state.draft : null;
  const focus = state.status === 'answered' ? state.focus : (draft?.focus ?? null);
  const kind = state.status === 'answered' ? state.kind : (draft?.kind ?? 'table');
  const text = answer?.content ?? draft?.text ?? null;
  const key = request?.key ?? null;
  if (key === null) return null;
  const firstEntry = checks.find((entry) => entry.handId === key) ?? unsavedEntries.find((entry) => entry.handId === key) ?? null;
  const firstCheck = state.status === 'answered' ? state.firstCheck : draft?.firstCheck ?? null;
  const followUp = state.status === 'answered' ? state.followUp : null;
  const followUpAnswer =
    lastFollowUp?.hand === key && lastFollowUp.question === followUp?.id && lastFollowUp.prompt === followUp.prompt
      ? lastFollowUp.choice
      : null;
  const isRevealed = revealedKey === key;
  const savedKind = request?.kind ?? (state.status === 'answered' ? state.kind : state.status === 'thinking' ? state.draft?.kind : undefined) ?? kind;
  const savedGroup = coachCheckGroup(key, savedKind);
  const unsaved = unsavedKeys.includes(key);

  const reveal = (): void => {
    setRevealedKey(key);
    onReviewReady?.();
  };

  const record = (action: string | null): void => {
    const answered = action !== null && firstCheck !== null;
    const entry: CoachCheckEntry = {
      handId: key,
      at: Date.now(),
      group: savedGroup,
      kind: answered ? 'answered' : 'skipped',
      action: answered ? (action as CoachCheckEntry['action']) : null,
      correct: answered ? action === firstCheck.answer : null,
    };
    const result = recordCoachCheck(entry);
    if (!result.saved) {
      setUnsavedKeys((current) => (current.includes(key) ? current : [...current, key]));
      setUnsavedEntries((current) => (current.some((row) => row.handId === key) ? current : [...current, entry]));
    }
    if (!answered) reveal();
  };

  const hasAnswer = answer !== null;
  const needsQuestion = firstEntry === null;
  const awaitingAi = firstEntry?.kind === 'answered' && !hasAnswer && !isRevealed;
  const followUpStage = firstEntry?.kind === 'answered' && hasAnswer && !isRevealed;

  if (!isRevealed && firstEntry !== null && !followUpStage && !awaitingAi) {
    return (
      <CoachShell title="Hand Coach" answer={null} thinking={false} sent="focus">
        <p className="mt-3 text-[14px] text-chalk-soft">
          {firstEntry.kind === 'skipped'
            ? 'You skipped the first check.'
            : firstEntry.correct === true
              ? 'Your first answer was correct.'
              : 'Your first answer was saved for this hand.'}
        </p>
        <Button className="mt-3" onClick={reveal}>Review hand</Button>
      </CoachShell>
    );
  }

  if (!isRevealed && needsQuestion) {
    return (
      <CoachShell title="Hand Coach" answer={null} thinking={state.status === 'thinking'} sent="focus">
        {state.status === 'failed' && <p className="mt-3 text-[14px] text-loss">Could not read this hand: {state.reason}</p>}
        {firstCheck !== null ? (
          <div data-first-check="" className="mt-3 rounded-[10px] border border-hair bg-panel-2 px-4 py-3">
            <p className="text-[13.5px] text-chalk-soft">{firstCheck.context}</p>
            <p className="mt-2 text-[14px] font-semibold text-chalk">{firstCheck.prompt}</p>
            <QuestionChoices question={firstCheck} onChoose={record} />
          </div>
        ) : state.status === 'answered' ? (
          <p className="mt-3 text-[14px] text-chalk-soft">No decision is available for a check.</p>
        ) : null}
        <Button className="mt-3" onClick={() => record(null)}>Review hand</Button>
      </CoachShell>
    );
  }

  if (awaitingAi) {
    return (
      <CoachShell title="Hand Coach" answer={null} thinking={state.status === 'thinking'} thinkingNote="Gemini is preparing your follow-up" sent="focus">
        <p className="mt-3 text-[13.5px] text-chalk-soft">Your first answer is saved. You can review the hand now.</p>
        <Button className="mt-3" onClick={reveal}>Review hand</Button>
      </CoachShell>
    );
  }

  if (followUpStage && followUp !== null) {
    return (
      <CoachShell title="Hand Coach" answer={answer} thinking={false} sent="focus" generatedBetChips={generatedBetChips}>
        {firstCheck !== null && firstEntry !== null && (
          <p className="mt-3 text-[13.5px] text-chalk-soft" data-first-check-saved="">
            First answer saved for this hand.
          </p>
        )}
        <div data-follow-up-check="" className="mt-3 rounded-[10px] border border-hair bg-panel-2 px-4 py-3">
          <p className="label text-chalk-mute">{answer?.source === 'offline' ? 'Rule-book follow-up' : 'Gemini follow-up'}</p>
          <p className="mt-2 text-[13.5px] text-chalk-soft">{followUp.context}</p>
          <p className="mt-2 text-[14px] font-semibold text-chalk">{followUp.prompt}</p>
          <QuestionChoices question={followUp} onChoose={(choice) => {
            setLastFollowUp({ hand: key, question: followUp.id, prompt: followUp.prompt, choice });
            reveal();
          }} />
        </div>
        <Button className="mt-3" onClick={reveal}>Review hand</Button>
      </CoachShell>
    );
  }

  if (!isRevealed) {
    return (
      <CoachShell title="Hand Coach" answer={answer} thinking={false} sent="focus">
        <p className="mt-3 text-[14px] text-chalk-soft">No follow-up question was available.</p>
        <Button className="mt-3" onClick={reveal}>Review hand</Button>
      </CoachShell>
    );
  }

  return (
    <CoachShell
      title="Hand Coach"
      answer={answer}
      thinking={state.status === 'thinking'}
      thinkingNote={draft === null ? undefined : 'Gemini is preparing your follow-up'}
      generatedBetChips={generatedBetChips}
      sent="focus"
      footer={
        <>
          {(offer?.kind === 'sendSummary' || offer?.kind === 'retryCloud') && (
            <SendSummaryOffer
              offer={offer}
              onAccept={() => {
                accept(offer);
              }}
            />
          )}
          {offer?.kind === 'explain' && (
            <div data-coach-offer="explain" className="mt-3">
              <Button
                className="min-h-[34px]! text-[13px]!"
                onClick={() => {
                  accept(offer);
                }}
              >
                <MessageSquareText size={14} aria-hidden="true" />
                Explain this hand
              </Button>
            </div>
          )}
        </>
      }
    >
      {text !== null && <HandCoachBody text={text} focus={focus} kind={kind} firstEntry={firstEntry} firstCheck={firstCheck} followUp={followUp} followUpAnswer={followUpAnswer} unsaved={unsaved} />}
    </CoachShell>
  );
}
