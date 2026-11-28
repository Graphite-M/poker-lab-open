import { ArrowLeft, Check, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useEffect, useEffectEvent, useMemo, useState, type ReactElement } from 'react';
import type { HeroDecision } from '../../analysis/replay';
import { buildHandFacts, type AgentReadFact } from '../../coach/facts';
import { buildTimeline, buttonSeatOf, type TimelineStep } from '../../analysis/timeline';
import type { Street } from '../../game/engine';
import type { HandRecord } from '../../game/record';
import { ACTION_NOUN, POSITION_NAME, STREET_NAME, actionSentence, resultText } from '../../text/en';
import { DecisionList } from '../../ui/DecisionList';
import { HandCoach } from '../../ui/HandCoach';
import { PlayingCard } from '../../ui/PlayingCard';
import { Button, Chip, IconButton, PageTitle, Sheet } from '../../ui/primitives';
import { isSyntheticDemo } from '../../analysis/demoHistory';
import { TableSurface, type TableSeat } from '../../ui/TableSurface';

interface HandViewerProps {
  record: HandRecord;
  onClose: () => void;
}

const DATE_FORMAT = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

const SHORT_STREET: Record<Street, string> = {
  preflop: 'Before flop',
  flop: 'Flop',
  turn: 'Turn',
  river: 'River',
};

/** One-line description of what happened at this timeline step. */
function stepSentence(step: TimelineStep, record: HandRecord): string {
  if (step.closing) return `Hand complete. ${resultText(record.heroNet, record.bigBlind)}.`;
  if (step.action === null) return 'Blinds posted.';
  const name = record.seats[step.action.seat]?.name ?? '';
  return `${STREET_NAME[step.street]}. ${actionSentence(name, step.action, record.bigBlind)}.`;
}

function seatsAt(step: TimelineStep, record: HandRecord, button: number): TableSeat[] {
  return step.seats.map((seat, index) => {
    const hero = index === record.heroSeat;
    const shown = step.closing ? (record.revealed?.[index] ?? null) : null;
    return {
      name: seat.name,
      stack: seat.stack,
      streetBet: seat.streetBet,
      folded: seat.folded,
      allIn: seat.allIn,
      hole: hero ? record.heroCards : shown,
      isButton: index === button,
      highlighted: step.action?.seat === index,
      lastAction: seat.lastAction,
      net: step.closing ? (record.nets?.[index] ?? (hero ? record.heroNet : null)) : null,
    };
  });
}

function VerdictChip({ decision }: { decision: HeroDecision }): ReactElement {
  return (
    <Chip tone={decision.followsSchema ? 'gain' : 'loss'}>
      {decision.followsSchema ? <Check size={13} strokeWidth={2.5} aria-hidden="true" /> : <X size={13} strokeWidth={2.5} aria-hidden="true" />}
      {decision.followsSchema ? 'Matches the plan' : `Plan: ${ACTION_NOUN[decision.advice]}`}
    </Chip>
  );
}

interface StreetGroup {
  street: Street;
  indexes: number[];
}

function groupByStreet(steps: readonly TimelineStep[]): StreetGroup[] {
  const groups: StreetGroup[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    const street = (steps[i] as TimelineStep).street;
    const last = groups[groups.length - 1];
    if (last !== undefined && last.street === street) last.indexes.push(i);
    else groups.push({ street, indexes: [i] });
  }
  return groups;
}

interface ScrubberProps {
  steps: readonly TimelineStep[];
  current: number;
  onSelect: (index: number) => void;
}

/** Clickable timeline dots grouped by street. */
function StreetScrubber({ steps, current, onSelect }: ScrubberProps): ReactElement {
  const groups = useMemo(() => groupByStreet(steps), [steps]);
  return (
    <div
      role="group"
      aria-label="Hand timeline"
      className="mt-3.5 flex flex-wrap items-start gap-y-2 border-t border-hair pt-3.5"
    >
      {groups.map((group, groupIndex) => (
        <div
          key={`${group.street}-${String(groupIndex)}`}
          className={`${groupIndex > 0 ? 'border-l border-hair pl-3' : ''} ${groupIndex < groups.length - 1 ? 'pr-3' : ''} flex flex-col gap-1.5`}
        >
          <div className="flex h-4 items-center gap-1.5">
            {group.indexes.map((stepIndex) => {
              const entry = steps[stepIndex] as TimelineStep;
              const isCurrent = stepIndex === current;
              const isMistake = entry.decision !== null && !entry.decision.followsSchema;
              const isGood = entry.decision !== null && entry.decision.followsSchema;
              const dotClass = isCurrent
                ? 'h-3 w-3 bg-emerald shadow-[0_0_0_3px_rgba(46,160,117,.28)]'
                : isMistake
                  ? 'h-2 w-2 bg-loss/80 hover:bg-loss'
                  : isGood
                    ? 'h-2 w-2 bg-gain/80 hover:bg-gain'
                    : stepIndex < current
                      ? 'h-2 w-2 bg-chalk-soft/55 hover:bg-chalk'
                      : 'h-2 w-2 bg-white/15 hover:bg-white/35';
              return (
                <button
                  key={stepIndex}
                  type="button"
                  aria-label={`${SHORT_STREET[group.street]}, step ${String(stepIndex + 1)} of ${String(steps.length)}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => {
                    onSelect(stepIndex);
                  }}
                  className="flex h-5 w-4 items-center justify-center rounded-full"
                >
                  <span className={`${dotClass} block rounded-full transition-all`} />
                </button>
              );
            })}
          </div>
          <span className="label text-[10px]!">{SHORT_STREET[group.street]}</span>
        </div>
      ))}
    </div>
  );
}

/** Step-by-step hand replay on the study table. */
export function HandViewer({ record, onClose }: HandViewerProps): ReactElement {
  const steps = useMemo(() => buildTimeline(record), [record]);
  // Imported hands hold real people's play, so their explanation is kept on this device.
  const coach = useMemo(
    () => ({
      key: record.id,
      kind: record.source === 'import' ? 'imported' as const : 'table' as const,
      build: (savedRead: AgentReadFact | null | undefined) =>
        buildHandFacts(record, { kind: record.source === 'import' ? 'imported' : 'table', savedRead }),
    }),
    [record],
  );
  const [position, setPosition] = useState(0);
  const [reviewReady, setReviewReady] = useState(false);
  const last = steps.length - 1;
  const index = Math.min(position, last);
  const step = steps[index] as TimelineStep;
  const button = buttonSeatOf(record);
  const decisions = steps.flatMap((entry) => (entry.decision === null ? [] : [entry.decision]));
  const heroSeat = record.seats[record.heroSeat];
  const played = record.playedAt > 0 ? DATE_FORMAT.format(record.playedAt) : null;

  const move = (by: number): void => {
    setPosition((current) => Math.max(0, Math.min(last, current + by)));
  };

  // Arrow keys step through the hand; a focused input keeps its own keys.
  const onKey = useEffectEvent((event: KeyboardEvent): void => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowRight') move(1);
    if (event.key === 'ArrowLeft') move(-1);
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

  return (
    <div>
      <PageTitle
        title="Hand Replay"
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1">
              <PlayingCard card={record.heroCards[0]} size="xs" />
              <PlayingCard card={record.heroCards[1]} size="xs" />
            </span>
            {heroSeat !== undefined && <Chip>{POSITION_NAME[heroSeat.position]}</Chip>}
            {isSyntheticDemo(record.id) && <Chip>Synthetic demo</Chip>}
          </div>
        }
        actions={
          <div className="flex flex-wrap items-center gap-4">
            {played !== null && <span className="tabular text-[12px] text-chalk-soft">{played}</span>}
            <Button tone="ghost" onClick={onClose}>
              <ArrowLeft size={15} aria-hidden="true" />
              Back
            </Button>
          </div>
        }
      />

      <div className="mx-auto mt-5 max-w-[980px]">
        <HandCoach request={coach} onReviewReady={() => setReviewReady(true)} />
      </div>

      {reviewReady && (
        <>
          <TableSurface
            seats={seatsAt(step, record, button)}
            heroSeat={record.heroSeat}
            board={step.board}
            pot={step.pot}
            bigBlind={record.bigBlind}
            finished={step.closing}
          />

          <div className="dock mx-auto mt-3 max-w-[980px] px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div aria-live="polite" className="flex min-h-[34px] flex-wrap items-center gap-3">
                <p className="text-[17px] font-semibold leading-tight tracking-[-0.01em] text-chalk">{stepSentence(step, record)}</p>
                {step.decision !== null && <VerdictChip decision={step.decision} />}
              </div>
              <div className="flex items-center gap-2">
                <IconButton
                  label="Previous step"
                  size={40}
                  disabled={index === 0}
                  onClick={() => {
                    move(-1);
                  }}
                >
                  <ChevronLeft size={18} aria-hidden="true" />
                </IconButton>
                <IconButton
                  label="Next step"
                  size={40}
                  disabled={index === last}
                  onClick={() => {
                    move(1);
                  }}
                >
                  <ChevronRight size={18} aria-hidden="true" />
                </IconButton>
              </div>
            </div>
            <StreetScrubber steps={steps} current={index} onSelect={setPosition} />
          </div>

          {decisions.length > 0 && (
            <div className="mx-auto mt-5 max-w-[980px]">
              <Sheet title="Your Decisions">
                <DecisionList
                  decisions={decisions}
                  selected={step.decision}
                  onSelect={(decision) => {
                    setPosition(steps.findIndex((entry) => entry.decision === decision));
                  }}
                />
              </Sheet>
            </div>
          )}
        </>
      )}
    </div>
  );
}
