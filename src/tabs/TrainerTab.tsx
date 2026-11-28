import { RotateCcw } from 'lucide-react';
import { useState, useSyncExternalStore, type ReactElement } from 'react';
import { sessionRng } from '../app/session';
import { logPracticeAnswer } from '../storage/practiceLog';
import { loadTrainerProgress, saveTrainerProgress } from '../storage/trainerProgress';
import { COACH_CHECK_WINDOW, getCoachChecksSnapshot, subscribeCoachChecks, summarizeCoachChecks } from '../storage/coachChecks';
import { DRILL_NAME, formatPercent, topicName } from '../text/en';
import { DRILL_IDS, type DrillId, type PracticeFocus } from '../trainer/drills';
import { recordAnswer, resetDrill, weakestBucket, type Progress } from '../trainer/progress';
import { Button, Chip, Figure, IconButton, Segmented, Sheet, Toggle } from '../ui/primitives';
import { SchemaDrill } from './trainer/SchemaDrill';
import { SolverDrill } from './trainer/SolverDrill';

/** How often the next question comes from the weakest topic when that option is on. */
const FOCUS_SHARE = 0.5;

const DRILL_OPTIONS = DRILL_IDS.map((drill) => ({ value: drill, label: DRILL_NAME[drill] }));

export function TrainerTab({ initialFocus }: { initialFocus: PracticeFocus | null }): ReactElement {
  const [drill, setDrill] = useState<DrillId>(initialFocus?.drill ?? 'preflop');
  const [guided, setGuided] = useState(initialFocus);
  const [progress, setProgress] = useState<Progress>(loadTrainerProgress);
  const coachChecks = useSyncExternalStore(subscribeCoachChecks, getCoachChecksSnapshot, getCoachChecksSnapshot);
  const coachScores = summarizeCoachChecks(coachChecks);
  const handChecks = coachChecks.filter((entry) => entry.group !== 'solver');
  const solverChecks = coachChecks.filter((entry) => entry.group === 'solver');
  // The browser can refuse storage; scores then last only until the page is closed.
  const [unsaved, setUnsaved] = useState(false);
  const [practiseWeakest, setPractiseWeakest] = useState(true);
  // Counts drill switches; picking a drill starts a fresh round.
  const [round, setRound] = useState(0);

  const score = progress[drill];
  const weakest = weakestBucket(score);

  const focus = (): string | undefined =>
    guided?.bucket ?? (practiseWeakest && sessionRng() < FOCUS_SHARE ? (weakest ?? undefined) : undefined);

  const keep = (updated: Progress): void => {
    setProgress(updated);
    setUnsaved(!saveTrainerProgress(updated));
  };

  const record = (topic: string, correct: boolean): void => {
    keep(recordAnswer(progress, drill, topic, correct));
    // Kept with its time, so Stats can show the score over time; the totals above stay the source of the score.
    logPracticeAnswer({ at: Date.now(), drill, bucket: topic, correct });
  };

  const reset = (): void => {
    if (!window.confirm(`Reset progress for "${DRILL_NAME[drill]}"? This cannot be undone.`)) return;
    keep(resetDrill(progress, drill));
  };

  const choose = (next: DrillId): void => {
    setGuided(null);
    setDrill(next);
    setRound((count) => count + 1);
  };

  return (
    <Sheet
      title="Practice"
      meta={<Segmented label="Drill" options={DRILL_OPTIONS} value={drill} compact onChange={choose} />}
      actions={
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <dl className="flex items-center divide-x divide-hair">
            <div className="pr-4">
              <Figure label="Accuracy" value={score.answered === 0 ? '—' : formatPercent(score.correct / score.answered)} size="sm" />
            </div>
            <div className="px-4">
              <Figure label="Streak" value={String(score.streak)} size="sm" />
            </div>
            <div className="pl-4">
              <Figure label="Answered" value={String(score.answered)} size="sm" />
            </div>
          </dl>
          <div className="flex items-center gap-2">
            {guided === null && (
              <Toggle
                label="Weakest spot"
                checked={practiseWeakest}
                onChange={setPractiseWeakest}
                chip={
                  weakest !== null ? (
                    <Chip tone="accent" className="h-[22px]! px-2! text-[11.5px]!">
                      {topicName(drill, weakest)}
                    </Chip>
                  ) : undefined
                }
              />
            )}
            <IconButton label="Reset progress" size={32} disabled={score.answered === 0} onClick={reset}>
              <RotateCcw size={15} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      }
    >
      {guided !== null && (
        <div aria-label="Practice focus" className="mb-5 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-hair bg-panel-2 px-4 py-2">
          <p className="text-[14px] font-semibold text-chalk">
            {topicName(guided.drill, guided.bucket)}{guided.facingBet ? ' facing a bet' : ''}
          </p>
          <Button onClick={() => choose(drill)}>End focus</Button>
        </div>
      )}
      {unsaved && (
        <p role="status" className="mb-5 rounded-[10px] border border-[rgba(201,74,74,.3)] bg-[rgba(201,74,74,.08)] px-4 py-2.5 text-[13.5px] text-loss">
          Browser could not save progress.
        </p>
      )}
      {handChecks.length > 0 && (
        <section aria-label="Hand checks" className="mb-6 rounded-[10px] border border-hair bg-panel-2 px-4 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[14px] font-semibold text-chalk">First attempts</h3>
            <span className="text-[12px] text-chalk-mute">Most recent {String(COACH_CHECK_WINDOW)} checks</span>
          </div>
          <dl className="grid gap-x-5 gap-y-1.5 text-[12.5px] sm:grid-cols-3">
            {([
              ['table', 'Table hands'],
              ['imported', 'Your imports'],
              ['synthetic', 'Synthetic demos'],
            ] as const).map(([group, label]) => {
              const score = coachScores[group];
              const result = score.answered === 0 ? `${String(score.skipped)} skipped` : `${String(score.correct)} of ${String(score.answered)} correct · ${String(score.skipped)} skipped`;
              return (
                <div key={group} className="flex items-baseline justify-between gap-3">
                  <dt className="text-chalk-mute">{label}</dt>
                  <dd className="tabular text-right text-chalk-soft" data-first-attempt-score={group}>{result}</dd>
                </div>
              );
            })}
          </dl>
        </section>
      )}
      {solverChecks.length > 0 && (
        <section aria-label="Showdown practice results" className="mb-6 max-w-[520px] rounded-[10px] border border-hair bg-panel-2 px-4 py-3">
          <dl className="flex items-baseline justify-between gap-3 text-[12.5px]">
            <dt className="text-chalk-mute">Showdown spots</dt>
            <dd data-first-attempt-score="solver" className="tabular text-right text-chalk-soft">
              {String(coachScores.solver.correct)} of {String(coachScores.solver.answered)} correct
            </dd>
          </dl>
        </section>
      )}
      {drill === 'solver' ? (
        <SolverDrill key={round} focus={focus} onAnswer={record} />
      ) : (
        <SchemaDrill key={round} drill={drill} focus={focus} facingBet={guided?.facingBet === true} onAnswer={record} />
      )}
    </Sheet>
  );
}
