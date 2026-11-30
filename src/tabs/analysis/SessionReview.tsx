import { Send } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement } from 'react';
import type { Analysis } from '../../analysis/analyze';
import { reviewSession, ruleBookAnswer, type CoachAnswer } from '../../coach/coach';
import type { SavedReview } from '../../coach/firestore';
import { coachRuntime } from '../../coach/runtime';
import { aggregateLines, buildSessionAggregate, offlineStudyPlan, reviewDocument, type StudyPlan } from '../../coach/sessionReview';
import type { HandRecord } from '../../game/record';
import { saveStudyPlanTime } from '../../storage/studyPlanMarker';
import { loadTrainerProgress } from '../../storage/trainerProgress';
import { CoachShell } from '../../ui/CoachCard';
import { Button } from '../../ui/primitives';

/** The review flow, one explicit state at a time. */
type ReviewState =
  | { status: 'idle' }
  | { status: 'asking' }
  | { status: 'answered'; answer: CoachAnswer<StudyPlan>; stored: 'saving' | 'saved' | { failed: string } };

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
const SAVED_SHOWN = 3;

/** A study plan's summary and its steps, for a fresh plan and for a saved one. */
function PlanBody({ plan, className = 'mt-3 text-[14.5px] leading-relaxed' }: { plan: { summary: string; steps: readonly string[] }; className?: string }): ReactElement {
  return (
    <div className={className}>
      <p className="text-chalk">{plan.summary}</p>
      <ol className="mt-2 list-decimal pl-5 text-chalk-soft">
        {plan.steps.map((step, index) => (
          <li key={`${String(index)}:${step.slice(0, 24)}`} className="py-0.5">
            {step}
          </li>
        ))}
      </ol>
    </div>
  );
}

interface SessionReviewProps {
  analysis: Analysis;
  records: readonly HandRecord[];
  /** A study plan was made and its time kept. */
  onPlanMade: () => void;
}

/** Study plan from anonymous totals: sent to the cloud only on a click, then saved for the anonymous user. */
export function SessionReview({ analysis, records, onPlanMade }: SessionReviewProps): ReactElement {
  const runtime = useSyncExternalStore(coachRuntime.subscribe, coachRuntime.getView);
  // Practice scores stay on this device until a plan is asked for; they are counts, like the totals.
  const aggregate = useMemo(() => buildSessionAggregate(analysis, records, loadTrainerProgress()), [analysis, records]);
  const lines = useMemo(() => aggregateLines(aggregate), [aggregate]);
  const [state, setState] = useState<ReviewState>({ status: 'idle' });
  const [saved, setSaved] = useState<SavedReview[]>([]);
  const controller = useRef<AbortController | null>(null);

  const savedCount = state.status === 'answered' && state.stored === 'saved' ? 1 : 0;
  useEffect(() => {
    let current = true;
    coachRuntime
      .loadReviews(SAVED_SHOWN)
      .then((rows) => {
        if (current) setSaved(rows);
      })
      .catch(() => {
        // Saved plans are a convenience; the review itself still works.
      });
    return () => {
      current = false;
    };
  }, [savedCount]);

  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const ask = async (retryCloud = false): Promise<void> => {
    controller.current?.abort();
    const own = new AbortController();
    controller.current = own;
    setState({ status: 'asking' });
    try {
      const env = await coachRuntime.environment();
      const answer = await reviewSession(aggregate, env, { consented: true, retryCloud }, own.signal);
      if (own.signal.aborted) return;
      saveStudyPlanTime(Date.now());
      onPlanMade();
      setState({ status: 'answered', answer, stored: 'saving' });
      const result = await coachRuntime.saveReview(reviewDocument(aggregate, answer.content, answer.source, answer.model));
      if (own.signal.aborted) return;
      setState({ status: 'answered', answer, stored: result.saved ? 'saved' : { failed: result.reason } });
    } catch {
      // Never a click that does nothing: anything unexpected still shows the rule-book plan and why.
      if (own.signal.aborted) return;
      const answer = ruleBookAnswer(offlineStudyPlan(aggregate), 'The AI part of the app did not respond. The rule-book coach wrote this plan.');
      saveStudyPlanTime(Date.now());
      onPlanMade();
      setState({ status: 'answered', answer, stored: { failed: 'the plan was written without the AI.' } });
    }
  };

  const enough = analysis.hands >= runtime.policy.reviewMinHands;
  const answer = state.status === 'answered' ? state.answer : null;
  const cloudRetryAvailable = answer?.cloudRetryAvailable === true;

  return (
    <div className="grid gap-4">
      <details open={cloudRetryAvailable} className="rounded-[10px] border border-hair bg-panel-2 px-4 py-3 text-[13.5px]">
        <summary className="cursor-pointer font-semibold text-chalk">Totals sent to the cloud</summary>
        <ul className="mt-2 grid gap-1 text-chalk-soft">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <p className="mt-2 text-chalk-soft">Poker Lab also tries to save your plan and a summary of your mistakes in Firestore under your anonymous ID.</p>
      </details>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          tone="emerald"
          disabled={!enough || state.status === 'asking'}
          aria-busy={state.status === 'asking'}
          onClick={() => {
            void ask(cloudRetryAvailable);
          }}
        >
          <Send size={15} aria-hidden="true" />
          {cloudRetryAvailable ? 'Send totals again' : 'Get a study plan'}
        </Button>
        {!enough && (
          <span className="text-[13px] text-chalk-soft">Needs {runtime.policy.reviewMinHands} saved hands</span>
        )}
      </div>
      {state.status !== 'idle' && (
        <CoachShell title="Study Plan" answer={answer} thinking={state.status === 'asking'} sent="totals">
          {answer !== null && <PlanBody plan={answer.content} />}
          {state.status === 'answered' && (
            <p role="status" className="mt-3 text-[12.5px] text-chalk-mute">
              {state.stored === 'saving'
                ? 'Saving…'
                : state.stored === 'saved'
                  ? 'Saved to your study history'
                  : `Not saved: ${state.stored.failed}`}
            </p>
          )}
        </CoachShell>
      )}
      {saved.length > 0 && (
        <section aria-labelledby="saved-plans">
          <h4 id="saved-plans" className="label mb-2">
            Saved study plans
          </h4>
          <ul className="grid gap-2">
            {saved.map((review) => (
              <li key={review.id} className="rounded-[10px] border border-hair bg-panel-2 px-4 py-3 text-[13.5px]">
                {review.createdAt !== null && (
                  <p className="tabular text-[12px] text-chalk-mute">{DATE_FORMAT.format(review.createdAt)}</p>
                )}
                <PlanBody plan={review} className="mt-1 text-[13.5px] leading-relaxed" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
