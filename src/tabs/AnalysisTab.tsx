import { Download, FlaskConical, Trash2, Upload, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import { HANDS_PER_PAGE, analyze, nextPage, type HandLine } from '../analysis/analyze';
import { isSyntheticDemo, syntheticDemoHistory } from '../analysis/demoHistory';
import { readHandFile, summarizeImport, type FileImport } from '../analysis/importHands';
import { cloneOpponentsFromImported } from '../analysis/opponents';
import { coachRuntime } from '../coach/runtime';
import { recommendPractice } from '../coach/sessionReview';
import { useWarmDeviceModel } from '../coach/useWarmDeviceModel';
import type { HandRecord } from '../game/record';
import { createBackup } from '../storage/backup';
import { clearHands, loadHands, saveHands } from '../storage/handStore';
import { clearCoachChecks } from '../storage/coachChecks';
import { upsertClonedOpponents } from '../storage/opponentStore';
import { loadTrainerProgress, saveTrainerProgress } from '../storage/trainerProgress';
import { CHIPS_PER_BB, LEAK_TITLE, POSITION_NAME, formatPercent, formatSignedBb, handClassName, importNotice } from '../text/en';
import type { PracticeFocus } from '../trainer/drills';
import { totalAnswered, type Progress } from '../trainer/progress';
import { InfoTip } from '../ui/InfoTip';
import { PlayChipsLine } from '../ui/PlayChipsNotice';
import { Button, Chip, Figure, Sheet, TABLE } from '../ui/primitives';
import { HandViewer } from './analysis/HandViewer';
import { ProgressSection } from './analysis/ProgressSection';
import { SessionReview } from './analysis/SessionReview';

const SECTION = 'mt-8 border-t border-hair pt-7';
/** Below this many hands a result per 100 hands is noise, so it is not shown. */
const MIN_HANDS_FOR_RATE = 30;
const HEADING = 'mb-4 text-[18px] font-semibold leading-tight tracking-[-0.015em] text-chalk';

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function timesInHands(count: number, hands: number): string {
  const times = count === 1 ? '1 time' : `${String(count)} times`;
  return `${times} in ${String(hands)} ${hands === 1 ? 'hand' : 'hands'}`;
}

/** Explicit import guard: one file import at a time, and no replay viewer left open across it. */
type ImportStatus = 'idle' | 'importing';

const toneOf = (value: number): 'gain' | 'loss' | 'plain' => (value > 0 ? 'gain' : value < 0 ? 'loss' : 'plain');
const colourOf = (value: number): string => (value > 0 ? 'text-gain' : value < 0 ? 'text-loss' : 'text-chalk-soft');

interface HandTableProps {
  hands: readonly HandLine[];
  onOpen: (id: string) => void;
}

/** A list of hands; clicking a hand opens it in the step-by-step replay viewer. */
function HandTable({ hands, onOpen }: HandTableProps): ReactElement {
  return (
    <div className="w-full max-w-[860px] overflow-x-auto overscroll-x-contain">
      <table className={TABLE.table}>
      <thead>
        <tr>
          <th scope="col" className={TABLE.head}>
            Hand
          </th>
          <th scope="col" className={TABLE.head}>
            Position
          </th>
          <th scope="col" className={TABLE.headNumber}>
            Mistakes
          </th>
          <th scope="col" className={TABLE.headNumber}>
            Net Chips
          </th>
        </tr>
      </thead>
      <tbody>
        {hands.map((hand) => (
          <tr key={hand.id} className={TABLE.row}>
            <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
              <button
                type="button"
                aria-label={`Open hand: ${handClassName(hand.handClass)}`}
                onClick={() => {
                  onOpen(hand.id);
                }}
                className="rounded-[4px] underline decoration-white/25 underline-offset-4 transition-colors hover:text-gain hover:decoration-gain"
              >
                {handClassName(hand.handClass)}
              </button>
              {isSyntheticDemo(hand.id) && <Chip className="ml-2 align-middle">Synthetic demo</Chip>}
            </th>
            <td className={`${TABLE.cell} text-chalk-soft`}>{POSITION_NAME[hand.position]}</td>
            <td className={`${TABLE.number} ${hand.mistakes > 0 ? 'text-loss' : 'text-chalk-mute'}`}>{String(hand.mistakes)}</td>
            <td className={`${TABLE.number} font-semibold ${colourOf(hand.netBb)}`}>{formatSignedBb(hand.netBb)}</td>
          </tr>
        ))}
      </tbody>
      </table>
    </div>
  );
}

/** Every hand, thirty at a time: "Show 30 more" for the next page, "Show all" for the whole list. */
function PagedHandTable({ hands, onOpen }: HandTableProps): ReactElement {
  const [shown, setShown] = useState(HANDS_PER_PAGE);
  const { more, left } = nextPage(hands.length, shown);
  return (
    <>
      <HandTable hands={hands.slice(0, shown)} onOpen={onOpen} />
      {left > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            onClick={() => {
              setShown(shown + more);
            }}
          >
            Show {String(more)} more
          </Button>
          <Button
            onClick={() => {
              setShown(hands.length);
            }}
          >
            Show all {String(hands.length)} hands
          </Button>
        </div>
      )}
    </>
  );
}

export function AnalysisTab({ onPractice }: { onPractice: (focus: PracticeFocus) => void }): ReactElement {
  useWarmDeviceModel();
  const [records, setRecords] = useState<HandRecord[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Trainer scores travel in the same backup file as saved hands.
  const [progress, setProgress] = useState<Progress>(loadTrainerProgress);
  const [openId, setOpenId] = useState<string | null>(null);
  // Changes when a study plan is made, so Progress reads the plan's time again.
  const [planStamp, setPlanStamp] = useState(0);
  const [importStatus, setImportStatus] = useState<ImportStatus>('idle');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    loadHands()
      .then((loaded) => {
        if (current) setRecords(loaded);
      })
      .catch((error: unknown) => {
        if (!current) return;
        setRecords([]);
        setNotice(`Could not load saved hands: ${reasonOf(error)}`);
      });
    return () => {
      current = false;
    };
  }, []);

  const analysis = useMemo(() => analyze(records ?? []), [records]);
  const practice = useMemo(() => recommendPractice(records ?? []), [records]);

  /** Restores practice progress from an imported backup and returns a status note. */
  const restoreProgress = (restored: Progress): string => {
    const replacing = totalAnswered(progress) > 0;
    if (replacing && !window.confirm('Backup includes Practice progress. Replace current progress?')) {
      return 'Skipped Practice progress from backup.';
    }
    if (!saveTrainerProgress(restored)) return 'Could not save Practice progress in this browser.';
    setProgress(restored);
    return 'Practice progress restored.';
  };

  const importFiles = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0 || importStatus === 'importing') return;
    setImportStatus('importing');
    setOpenId(null);
    try {
      const read: FileImport[] = [];
      for (const file of files) read.push(readHandFile(await file.text()));
      const imported = read.flatMap((result) => result.records);
      if (imported.length > 0) {
        await saveHands(imported);
        setRecords(await loadHands());
      }
      const restored = read.map((result) => result.progress).findLast((found) => found !== null);
      const parts = [importNotice(summarizeImport(read)), restored == null ? '' : restoreProgress(restored)];
      setNotice(parts.filter((part) => part.length > 0).join(' '));
    } catch (error) {
      setNotice(`Could not read file: ${reasonOf(error)}`);
    } finally {
      setImportStatus('idle');
    }
  };

  /** The made-up demo hands, imported the same way as a file, so the whole import path can be tried without one. */
  const loadDemo = async (): Promise<void> => {
    if (importStatus === 'importing') return;
    setImportStatus('importing');
    setOpenId(null);
    try {
      const demo = readHandFile(syntheticDemoHistory()).records;
      await saveHands(demo);
      setRecords(await loadHands());
      setNotice(`Imported ${String(demo.length)} synthetic demo hands: made up for this lab, no real players. They are labelled "Synthetic demo".`);
    } catch (error) {
      setNotice(`Could not load the demo hands: ${reasonOf(error)}`);
    } finally {
      setImportStatus('idle');
    }
  };

  const exportBackup = (): void => {
    const backup = createBackup(records ?? [], progress, new Date());
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'poker-lab-backup.json';
    link.click();
    URL.revokeObjectURL(url);
  };

  const removeAll = async (): Promise<void> => {
    if (!window.confirm('Delete all saved hands? This cannot be undone.')) return;
    try {
      await clearHands();
      const checksCleared = clearCoachChecks();
      coachRuntime.answers.forgetAll();
      setOpenId(null);
      setRecords([]);
      setNotice(checksCleared ? 'All hands and hand checks deleted.' : 'Hands deleted, but this browser could not clear saved hand-check IDs.');
    } catch (error) {
      setNotice(`Could not delete hands: ${reasonOf(error)}`);
    }
  };

  const importedHands = useMemo(() => (records ?? []).filter((record) => record.source === 'import'), [records]);
  const hasDemo = importedHands.some((record) => isSyntheticDemo(record.id));

  const cloneOpponents = (): void => {
    const profiles = cloneOpponentsFromImported(importedHands);
    if (profiles.length === 0) {
      setNotice('No opponents found in imported hands.');
      return;
    }
    const saved = upsertClonedOpponents(profiles);
    if (saved.length === 0) {
      setNotice('Could not save opponents in this browser.');
      return;
    }
    setNotice(`${String(profiles.length)} ${profiles.length === 1 ? 'Style Twin' : 'Style Twins'} built. Seat them from Agents & Style Twins at Play Table.`);
  };

  const openHand = (id: string): void => {
    setOpenId(id);
    window.scrollTo({ top: 0 });
  };

  const opened = openId === null ? undefined : records?.find((record) => record.id === openId);
  if (opened !== undefined) {
    return (
      <HandViewer
        key={opened.id}
        record={opened}
        onClose={() => {
          setOpenId(null);
        }}
      />
    );
  }

  const hasHands = analysis.hands > 0;
  const rateShown = analysis.hands >= MIN_HANDS_FOR_RATE;
  const margin = !rateShown || analysis.margin95 === null ? undefined : `±${String(Math.round(analysis.margin95 * CHIPS_PER_BB))}`;

  return (
    <Sheet
      title="Stats"
      actions={
        <div className="flex flex-wrap gap-2">
          <input
            ref={fileInput}
            type="file"
            accept=".txt,.json,text/plain,application/json"
            multiple
            hidden
            onChange={(event) => {
              void importFiles(event);
            }}
          />
          <Button
            disabled={importStatus === 'importing'}
            aria-busy={importStatus === 'importing'}
            onClick={() => {
              fileInput.current?.click();
            }}
          >
            <Upload size={15} aria-hidden="true" />
            {importStatus === 'importing' ? 'Importing…' : 'Import hand history'}
          </Button>
          {records !== null && !hasDemo && (
            <Button
              disabled={importStatus === 'importing'}
              onClick={() => {
                void loadDemo();
              }}
            >
              <FlaskConical size={15} aria-hidden="true" />
              Load demo hands
            </Button>
          )}
          {importedHands.length > 0 && (
            <Button disabled={importStatus === 'importing'} onClick={cloneOpponents}>
              <UserPlus size={15} aria-hidden="true" />
              Build Style Twins
            </Button>
          )}
          <Button disabled={!hasHands && totalAnswered(progress) === 0} onClick={exportBackup}>
            <Download size={15} aria-hidden="true" />
            Export Backup
          </Button>
          <Button
            disabled={!hasHands}
            onClick={() => {
              void removeAll();
            }}
          >
            <Trash2 size={15} aria-hidden="true" />
            Clear All
          </Button>
        </div>
      }
    >
      <PlayChipsLine afterFirstOpen className="-mt-3 mb-5" />
      {notice !== null && (
        <p role="status" className="mb-6 rounded-[10px] border border-hair-2 bg-panel-2 px-4 py-3 text-[14px] text-chalk">
          {notice}
        </p>
      )}

      {records === null && <p className="text-[14.5px] text-chalk-soft">Loading hands...</p>}

      {records !== null && !hasHands && (
        <p className="max-w-[56ch] text-[15px] text-chalk-soft">
          No hands yet. Play at Play Table, or import your own hand history (.txt): it is read on this device.
        </p>
      )}

      {hasHands && (
        <>
          <dl className="stats-summary grid grid-cols-2 items-end gap-x-8 gap-y-6 rounded-[12px] border border-hair bg-panel-2 p-5 sm:grid-cols-3 2xl:grid-cols-6">
            <Figure label="Hands" value={String(analysis.hands)} />
            <Figure label="Net Chips" value={formatSignedBb(analysis.netBb)} tone={toneOf(analysis.netBb)} />
            <Figure
              help={
                <InfoTip term="chips per 100 hands">
                  Your average result over 100 hands, in chips (10 chips are one big blind); it appears after {MIN_HANDS_FOR_RATE} hands,
                  because fewer say too little.
                </InfoTip>
              }
              label="Chips per 100 hands"
              value={rateShown ? formatSignedBb(Math.round(analysis.bbPer100 * CHIPS_PER_BB) / CHIPS_PER_BB) : '—'}
              note={rateShown ? margin : `after ${String(MIN_HANDS_FOR_RATE)} hands`}
              tone={rateShown ? toneOf(analysis.bbPer100) : 'plain'}
            />
            <Figure
              label="Matched the plan"
              value={analysis.decisions === 0 ? '—' : formatPercent(analysis.schemaAccuracy)}
              help={
                <InfoTip term="matched the plan">
                  Each of your {analysis.decisions} decisions was compared with the lab's plan, a simple rule set for weaker opponents;{' '}
                  {formatPercent(analysis.schemaAccuracy)} chose the same kind of move (fold, call or raise).
                </InfoTip>
              }
            />
            <Figure label="Hands Played" value={formatPercent(analysis.vpip)} />
            <Figure label="Raised before the flop" value={formatPercent(analysis.pfr)} />
          </dl>

          {practice !== null && (
            <section aria-labelledby="practice-recommendation" className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-hair bg-panel-2 p-4">
              <div>
                <h3 id="practice-recommendation" className="text-[15px] font-semibold text-chalk">{LEAK_TITLE[practice.mistake]}</h3>
                <p className="mt-1 text-[13px] text-chalk-soft">
                  {practice.hands} of {practice.sampleSize} {practice.source === 'demo' ? 'demo hands' : 'your latest hands'}
                </p>
              </div>
              <Button tone="emerald" onClick={() => onPractice(practice.focus)}>
                {practice.source === 'demo' ? 'Try demo practice' : 'Practice this spot'}
              </Button>
            </section>
          )}

          <section aria-labelledby="analysis-review" className={SECTION}>
            <h3 id="analysis-review" className={HEADING}>
              Session Review
            </h3>
            <SessionReview
              analysis={analysis}
              records={records ?? []}
              onPlanMade={() => {
                setPlanStamp((stamp) => stamp + 1);
              }}
            />
          </section>

          <section aria-labelledby="analysis-leaks" className={SECTION}>
            <h3 id="analysis-leaks" className={HEADING}>
              Common Mistakes
            </h3>
            {analysis.leaks.length === 0 ? (
              <p className="text-[14.5px] text-chalk-soft">None. Every decision matched the recommended play.</p>
            ) : (
              <table className={`${TABLE.table} max-w-[860px]`}>
                <thead>
                  <tr>
                    <th scope="col" className={TABLE.head}>
                      Mistake
                    </th>
                    <th scope="col" className={TABLE.head}>
                      Frequency
                    </th>
                    <th scope="col" className={TABLE.headNumber}>
                      Net Chips
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.leaks.map((leak) => (
                    <tr key={leak.id} className={`${TABLE.row} align-top`}>
                      <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
                        {LEAK_TITLE[leak.id]}
                      </th>
                      <td className={`${TABLE.cell} text-chalk-soft`}>{timesInHands(leak.count, leak.handIds.length)}</td>
                      <td className={`${TABLE.number} font-semibold ${colourOf(leak.netBb)}`}>{formatSignedBb(leak.netBb)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section aria-labelledby="analysis-seats" className={SECTION}>
            <h3 id="analysis-seats" className={HEADING}>
              By Position
            </h3>
            <div className="w-full max-w-[860px] overflow-x-auto overscroll-x-contain">
              <table className={TABLE.table}>
                <thead>
                  <tr>
                    <th scope="col" className={TABLE.head}>
                      Position
                    </th>
                    <th scope="col" className={TABLE.headNumber}>
                      Hands
                    </th>
                    <th scope="col" className={TABLE.headNumber}>
                      Played
                    </th>
                    <th scope="col" className={TABLE.headNumber}>
                      Raised
                    </th>
                    <th scope="col" className={TABLE.headNumber}>
                      Net Chips
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {analysis.byPosition.map((line) => (
                    <tr key={line.position} className={TABLE.row}>
                      <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
                        {POSITION_NAME[line.position]}
                      </th>
                      <td className={`${TABLE.number} text-chalk-soft`}>{String(line.hands)}</td>
                      <td className={`${TABLE.number} text-chalk-soft`}>{formatPercent(line.vpip)}</td>
                      <td className={`${TABLE.number} text-chalk-soft`}>{formatPercent(line.pfr)}</td>
                      <td className={`${TABLE.number} font-semibold ${colourOf(line.netBb)}`}>{formatSignedBb(line.netBb)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section aria-labelledby="analysis-progress" className={SECTION}>
            <h3 id="analysis-progress" className={HEADING}>
              Progress
            </h3>
            <ProgressSection key={planStamp} records={records ?? []} />
          </section>

          {analysis.worstHands.length > 0 && (
            <section aria-labelledby="analysis-costly" className={SECTION}>
              <h3 id="analysis-costly" className={HEADING}>
                Costliest Hands
              </h3>
              <HandTable hands={analysis.worstHands} onOpen={openHand} />
            </section>
          )}

          <section aria-labelledby="analysis-recent" className={SECTION}>
            <h3 id="analysis-recent" className={HEADING}>
              Recent Hands
            </h3>
            <PagedHandTable hands={analysis.handsNewestFirst} onOpen={openHand} />
          </section>
        </>
      )}
    </Sheet>
  );
}
