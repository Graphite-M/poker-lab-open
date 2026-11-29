import { Cloud, Cpu, Download, NotebookText, ShieldCheck } from 'lucide-react';
import { useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { sourceLabel, type AnswerSource, type CoachAnswer, type SentContent } from '../coach/coach';
import { coachRuntime } from '../coach/runtime';
import { Button } from './primitives';

const SOURCE_ICON: Record<AnswerSource, typeof Cpu> = { on_device: Cpu, in_cloud: Cloud, offline: NotebookText };

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;

/** Where the visible answer came from and what left the device, shown only once an answer exists. */
export function SourceBadge({ answer, sent }: { answer: CoachAnswer<unknown>; sent: SentContent }): ReactElement {
  const Icon = SOURCE_ICON[answer.source];
  return (
    <span data-answer-source={answer.source} className="chip-pill tabular gap-1.5 text-chalk-soft">
      <Icon size={13} aria-hidden="true" className={answer.source === 'offline' ? 'text-chalk-mute' : 'text-emerald'} />
      {sourceLabel(answer, sent)}
      {answer.source !== 'offline' && (
        <span className="text-chalk-mute">· {answer.savedAt === null ? seconds(answer.latencyMs) : 'saved'}</span>
      )}
    </span>
  );
}

/** Offers the Gemini Nano download when Chrome says it can be downloaded, and says so when Gemini Nano did not start. */
export function DeviceModelOffer(): ReactElement | null {
  const runtime = useSyncExternalStore(coachRuntime.subscribe, coachRuntime.getView, coachRuntime.getView);
  if (runtime.firebase === 'starting') return null;
  if (runtime.download.status === 'downloading') {
    return (
      <span role="status" className="tabular text-[12.5px] text-chalk-soft">
        Downloading Gemini Nano · {Math.round(runtime.download.share * 100)}%
      </span>
    );
  }
  if (runtime.warmup.status === 'failed') {
    return (
      <span role="status" className="text-[12.5px] text-chalk-mute">
        {runtime.warmup.reason}
      </span>
    );
  }
  if (runtime.deviceModel !== 'downloadable') return null;
  return (
    <Button
      className="min-h-[32px]! text-[13px]!"
      onClick={() => {
        void coachRuntime.downloadModel();
      }}
    >
      <Download size={14} aria-hidden="true" />
      Download Gemini Nano
    </Button>
  );
}

interface CoachShellProps {
  title: string;
  answer: CoachAnswer<unknown> | null;
  thinking: boolean;
  /** What a cloud answer was given: one hand's focus context or the session totals. */
  sent: SentContent;
  generatedBetChips?: number;
  /** Said next to the spinner while the model is asked; "Thinking…" by default. */
  thinkingNote?: string;
  children?: ReactNode;
  /** A next step shown after the reason it answers, such as sending focus details. */
  footer?: ReactNode;
}

const CHECKED_AGAINST: Record<SentContent, string> = {
  focus: 'Gemini selected the follow-up. Poker Lab calculated the answer.',
  totals: 'Numbers and Practice scores checked against your totals',
};

/** The frame every coach answer sits in: title, source after the call, verifier note, fallback reason. */
export function CoachShell({ title, answer, thinking, sent, generatedBetChips, thinkingNote = 'Thinking…', children, footer }: CoachShellProps): ReactElement {
  return (
    <section
      aria-label={title}
      aria-busy={thinking}
      data-coach-state={thinking ? 'thinking' : answer === null ? 'idle' : answer.source}
      className="rounded-[12px] border border-hair bg-panel px-5 py-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-[15px] font-semibold text-chalk">{title}</h3>
        <div className="flex flex-wrap items-center gap-2">
          {answer !== null && <SourceBadge answer={answer} sent={sent} />}
          <DeviceModelOffer />
        </div>
      </header>
      {thinking && (
        <p role="status" className="mt-3 flex items-center gap-2 text-[14px] text-chalk-soft">
          <span className="animate-shimmer h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
          {thinkingNote}
        </p>
      )}
      {children}
      {answer !== null && answer.source !== 'offline' && answer.verification?.passed === true && (
        <p className="mt-3 flex items-center gap-1.5 text-[12.5px] text-chalk-mute">
          <ShieldCheck size={13} aria-hidden="true" />
          {sent === 'focus' && generatedBetChips !== undefined
            ? (answer.savedAt === null
              ? `Gemini set the bet to ${String(generatedBetChips)} chips. Poker Lab calculated the answer.`
              : `Saved Gemini bet: ${String(generatedBetChips)} chips. Poker Lab calculated the answer.`)
            : CHECKED_AGAINST[sent]}
        </p>
      )}
      {answer?.routeNote != null && <p className="mt-1.5 text-[12.5px] text-chalk-mute">{answer.routeNote}</p>}
      {answer?.fallbackReason != null && <p className="mt-3 text-[12.5px] text-chalk-mute">{answer.fallbackReason}</p>}
      {footer}
    </section>
  );
}
