import { RotateCcw, Users } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactElement } from 'react';
import { sessionRng } from '../../app/session';
import { openRaiseSize, reraiseSize } from '../../core/schema';
import { buildHandFacts } from '../../coach/facts';
import type { HandCoachRequest } from '../../coach/useHandCoach';
import { useWarmDeviceModel } from '../../coach/useWarmDeviceModel';
import { readEvidence } from '../../game/adaptive';
import { BOTS, decide } from '../../game/bots';
import type { DecisionView, PlayerAction } from '../../game/engine';
import { ACTION_NOUN, CHIPS_PER_BB, formatBb, formatSignedBb, resultText } from '../../text/en';
import { DecisionList } from '../../ui/DecisionList';
import { HandCoach } from '../../ui/HandCoach';
import { InfoTip } from '../../ui/InfoTip';
import { Button, Chip, IconButton, PageTitle, Segmented, Sheet, Toggle } from '../../ui/primitives';
import { TableSurface } from '../../ui/TableSurface';
import { OpponentLineupModal } from './OpponentLineupModal';
import { restoreFocusOnClose } from './modalFocus';
import { isDemoTwin, TABLE_SIZES } from '../../storage/opponentStore';
import {
  BIG_BLIND,
  HERO_SEAT,
  sparring,
  TABLE_AGENT_POLICY_OPTIONS,
  type FinishedHand,
  type Pace,
  type SeatAgentConfig,
  type TableView,
} from './session';

const PACE_OPTIONS: readonly { value: Pace; label: string }[] = [
  { value: 'slow', label: 'Slow' },
  { value: 'fast', label: 'Fast' },
];

const SLIDER_STEP = BIG_BLIND / 2;
const CHIP_NUMBER = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });

const bb = (chips: number): string => formatBb(chips, BIG_BLIND);

interface SizePreset {
  label: string;
  to: number;
}

/**
 * Quick bet sizes for the spot. Before the flop starts with the standard raise/re-raise size; later rounds use pot fractions.
 */
function sizePresets(view: DecisionView): { presets: SizePreset[]; initial: number } {
  const { legal } = view;
  const raiseTo = (share: number): number => view.currentBet + share * (view.pot + view.toCall);
  const raw: SizePreset[] = [{ label: 'Smallest', to: legal.minRaiseTo }];
  let initial: number;
  if (view.street === 'preflop' && (view.situation === 'unopened' || view.situation === 'limped')) {
    initial = openRaiseSize(view.bigBlind, view.callers);
    raw.push({ label: 'Standard', to: initial });
  } else if (view.street === 'preflop' && view.currentBet > 0) {
    initial = reraiseSize(view.currentBet);
    raw.push({ label: 'Triple', to: initial });
  } else {
    initial = raiseTo(2 / 3);
    raw.push({ label: 'Half pot', to: raiseTo(1 / 2) }, { label: 'Two-thirds', to: initial });
  }
  raw.push({ label: 'Pot', to: raiseTo(1) }, { label: 'All in', to: legal.maxRaiseTo });

  const clamp = (chips: number): number => Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, Math.round(chips)));
  const presets: SizePreset[] = [];
  for (const preset of raw) {
    const to = clamp(preset.to);
    if (!presets.some((kept) => kept.to === to)) presets.push({ label: preset.label, to });
  }
  return { presets, initial: clamp(initial) };
}

function hintText(action: PlayerAction): string {
  const size = action.to === undefined ? '' : ` ${action.type === 'raise' ? 'to ' : ''}${bb(action.to)}`;
  return `Plan: ${ACTION_NOUN[action.type]}${size}`;
}

function parseChips(text: string): number | null {
  const cleaned = text.replaceAll(',', '').trim();
  const value = Number(cleaned);
  return cleaned !== '' && Number.isFinite(value) && value > 0 ? value : null;
}

function ActionDock({ view, showHint }: { view: DecisionView; showHint: boolean }): ReactElement {
  const { legal } = view;
  const { presets, initial } = sizePresets(view);
  const [raiseTo, setRaiseTo] = useState(initial);
  const [draft, setDraft] = useState<string | null>(null);
  const opening = view.currentBet === 0;
  const hint = useMemo(() => (showHint ? decide(BOTS.schema, view, sessionRng) : null), [showHint, view]);
  const hinted = (kind: 'fold' | 'passive' | 'raise'): string => {
    if (hint === null) return '';
    const group = hint.type === 'fold' ? 'fold' : hint.type === 'check' || hint.type === 'call' ? 'passive' : 'raise';
    return group === kind ? 'act-hint' : '';
  };

  const span = legal.maxRaiseTo - legal.minRaiseTo;
  const share = (chips: number): string => `${String(span > 0 ? ((chips - legal.minRaiseTo) / span) * 100 : 100)}%`;
  const commitDraft = (): void => {
    const value = draft === null ? null : parseChips(draft);
    if (value !== null) {
      const tableAmount = Math.round((value / CHIPS_PER_BB) * BIG_BLIND);
      setRaiseTo(Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, tableAmount)));
    }
    setDraft(null);
  };

  return (
    <div className="dock animate-settle mx-auto max-w-[740px] p-3">
      {hint !== null && <p className="sr-only">{hintText(hint)}</p>}
      {legal.canRaise && (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <div role="radiogroup" aria-label="Bet size" className="flex gap-0.5 rounded-[9px] border border-hair bg-panel-2 p-[3px]">
            {presets.map((preset) => {
              const chosen = preset.to === raiseTo;
              const suggested = hint?.to !== undefined && hint.to === preset.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  role="radio"
                  aria-checked={chosen}
                  onClick={() => {
                    setRaiseTo(preset.to);
                    setDraft(null);
                  }}
                  className={`${chosen ? 'bg-panel-3 text-chalk shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-chalk-soft hover:text-chalk'} ${suggested ? 'ring-1 ring-emerald' : ''} tabular min-h-[28px] rounded-[6px] px-2.5 text-[12px] font-semibold transition-colors`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          {span > 0 && (
            <div className="relative flex min-w-[140px] flex-1 items-center">
              {hint?.to !== undefined && hint.type !== 'call' && (
                <span
                  aria-hidden="true"
                  className="absolute -top-[4px] h-[7px] w-[2px] -translate-x-1/2 rounded-full bg-emerald"
                  style={{ left: `calc(7px + (100% - 14px) * ${String(Math.min(1, Math.max(0, (hint.to - legal.minRaiseTo) / span)))})` }}
                />
              )}
              <input
                type="range"
                aria-label="Bet size in chips"
                min={legal.minRaiseTo}
                max={legal.maxRaiseTo}
                step={SLIDER_STEP}
                value={raiseTo}
                onChange={(event) => {
                  setRaiseTo(Math.min(legal.maxRaiseTo, Number(event.target.value)));
                  setDraft(null);
                }}
                style={{ '--pct': share(raiseTo) } as CSSProperties}
                className="slider w-full"
              />
            </div>
          )}
          <label className="flex h-[32px] w-[108px] items-center rounded-[8px] border border-hair-2 bg-panel-2 pr-2.5 focus-within:border-white/30">
            <span className="sr-only">Bet in chips</span>
            <input
              inputMode="decimal"
              value={draft ?? CHIP_NUMBER.format(Math.round(((raiseTo / BIG_BLIND) * CHIPS_PER_BB) * 10) / 10)}
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              onBlur={commitDraft}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitDraft();
              }}
              className="tabular h-full w-full min-w-0 bg-transparent pl-2.5 text-right text-[13.5px] font-semibold text-chalk outline-none"
            />
            <span className="ml-1 text-[11px] font-semibold text-chalk-mute">chips</span>
          </label>
        </div>
      )}
      <div className="grid grid-cols-[1fr_1fr_1.35fr] gap-2.5">
        <button
          type="button"
          disabled={legal.canCheck}
          onClick={() => {
            sparring.act({ type: 'fold' });
          }}
          className={`act act-ghost ${hinted('fold')}`}
        >
          Fold
        </button>
        {legal.canCheck ? (
          <button
            type="button"
            onClick={() => {
              sparring.act({ type: 'check' });
            }}
            className={`act act-emerald ${hinted('passive')}`}
          >
            Check
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              sparring.act({ type: 'call' });
            }}
            className={`act act-emerald tabular ${hinted('passive')}`}
          >
            Call {bb(legal.callAmount)}
          </button>
        )}
        <button
          type="button"
          disabled={!legal.canRaise}
          onClick={() => {
            sparring.act({ type: opening ? 'bet' : 'raise', to: raiseTo });
          }}
          className={`act act-crimson tabular ${hinted('raise')}`}
        >
          {opening ? 'Bet' : 'Raise to'} {bb(raiseTo)}
        </button>
      </div>
    </div>
  );
}


function twinKind(agent: SeatAgentConfig | undefined): 'history' | 'demo' | undefined {
  if (agent?.kind !== 'twin') return undefined;
  return isDemoTwin(agent) ? 'demo' : 'history';
}

const handsText = (hands: number): string => `${String(hands)} ${hands === 1 ? 'hand' : 'hands'}`;

/** What the coach explains once a table hand is over; the hand id changes with every hand. */
function coachRequest(finished: FinishedHand | null): HandCoachRequest | null {
  if (finished === null) return null;
  return {
    key: finished.record.id,
    build: (savedRead) => buildHandFacts(finished.record, { kind: 'table', agentRead: finished.agentRead, savedRead }),
  };
}

/** Header status for online adaptation: still learning, or the read the agents are acting on. */
function AdaptiveStatus({ table }: { table: TableView }): ReactElement | null {
  if (!table.adaptiveEnabled) return null;
  const { tag, handsTracked } = table.adaptationSummary;
  return (
    <span data-adaptive-tag={tag ?? 'learning'} className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-chalk-soft">
      <span className={`${tag === null ? 'animate-shimmer' : ''} h-1.5 w-1.5 rounded-full bg-emerald`} aria-hidden="true" />
      {tag === null ? `Adapting to your play · ${handsText(handsTracked)}` : tag}
    </span>
  );
}

/** What "Adapting to your play" means, with the counts the agents have seen so far. */
function AdaptiveHelp({ table }: { table: TableView }): ReactElement | null {
  if (!table.adaptiveEnabled) return null;
  const { tag, explanation, handsTracked } = table.adaptationSummary;
  const evidence = tag === null ? null : readEvidence(tag, table.heroTendencies);
  return (
    <InfoTip term={tag === null ? 'adapting to your play' : `the read "${tag}"`}>
      {tag === null
        ? `The agents count how often you fold, call and bet. After ${handsText(handsTracked)} no habit is clear yet; once one is, they change their style against it and name it here.`
        : `${evidence ?? ''} ${explanation ?? ''}`.trim()}
    </InfoTip>
  );
}

function OpenAgentStatus({ table }: { table: TableView }): ReactElement | null {
  if (table.agentPolicy === 'style') return null;
  const label = TABLE_AGENT_POLICY_OPTIONS.find((option) => option.value === table.agentPolicy)?.label ?? 'Open agent';
  const pending = table.pendingAgentPolicy === null
    ? null
    : TABLE_AGENT_POLICY_OPTIONS.find((option) => option.value === table.pendingAgentPolicy)?.label;
  return (
    <span className="inline-flex items-center gap-1.5">
      <Chip tone="plain">{label} · {String(table.agentResponses)} responses</Chip>
      {pending !== null && pending !== undefined && <Chip tone="accent">Next hand · {pending}</Chip>}
      <InfoTip term={`${label} learning`}>
        Agents adjust after you fold, call or raise against their bets. A selected policy starts with fresh observations on the next hand.
      </InfoTip>
      <IconButton
        label="Reset learning"
        size={32}
        onClick={() => {
          sparring.resetAgentLearning();
        }}
      >
        <RotateCcw size={14} aria-hidden="true" />
      </IconButton>
    </span>
  );
}

/** The read the adaptive agents act on, shown after a hand: its name, the counts behind it on demand. */
function AgentRead({ table }: { table: TableView }): ReactElement | null {
  const { explanation, tag } = table.adaptationSummary;
  if (table.agentPolicy !== 'style' || !table.adaptiveEnabled || explanation === null || tag === null) return null;
  return (
    <div data-agent-read={tag} className="mt-2.5 flex items-center gap-2 rounded-[10px] border border-hair bg-panel px-4 py-2">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[13px] text-chalk-soft">
        <span className="font-semibold text-chalk">{tag}</span>
      </p>
      <AdaptiveHelp table={table} />
      <IconButton
        label="Reset Read"
        size={32}
        onClick={() => {
          sparring.resetAdaptation();
        }}
      >
        <RotateCcw size={14} aria-hidden="true" />
      </IconButton>
    </div>
  );
}

function OpenAgentBetNote({ trace }: { trace: NonNullable<FinishedHand['openAgentBet']> | null }): ReactElement | null {
  if (trace === null) return null;
  const sameSize = trace.actualTo === trace.emptyMemoryTo;
  const message = sameSize
    ? `${trace.seatName} · ${String(trace.publicObservations)} public observations · Same ${trace.street} bet size with or without memory: ${bb(trace.actualTo)}.`
    : `${trace.seatName} · ${String(trace.publicObservations)} public observations · Memory changed the ${trace.street} bet from ${bb(trace.emptyMemoryTo)} to ${bb(trace.actualTo)}.`;

  return (
    <p data-open-agent-bet-trace="finished" className="mt-2.5 rounded-[10px] border border-hair bg-panel px-4 py-2 text-[13px] text-chalk-soft">
      {message}
    </p>
  );
}

function PhaseDock({ table, hints }: { table: TableView; hints: boolean }): ReactElement | null {
  switch (table.phase) {
    case 'heroTurn':
      return table.heroView === null ? null : (
        <ActionDock key={`${String(table.handNumber)}-${table.street}-${String(table.pot)}`} view={table.heroView} showHint={hints} />
      );
    case 'agentTurn': {
      const actingSeat = table.seats.find((seat) => seat.isTurn);
      return actingSeat === undefined ? null : (
        <div className="flex min-h-[76px] items-center justify-center gap-2.5 text-[14px] text-chalk-soft">
          <span className="animate-shimmer h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
          <span className="font-semibold text-chalk">{actingSeat.name}</span> to act
        </div>
      );
    }
    case 'handFinished':
      return table.heroNet === null ? null : (
        <>
          <div className="dock animate-settle flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-3 pl-5">
            <p
              className={`${table.heroNet > 0 ? 'text-gain' : table.heroNet < 0 ? 'text-loss' : 'text-chalk'} tabular text-[20px] font-semibold leading-tight tracking-[-0.015em]`}
            >
              {resultText(table.heroNet, BIG_BLIND)}
            </p>
            <button
              type="button"
              autoFocus
              onClick={() => {
                sparring.nextHand();
              }}
              className="act act-emerald min-w-[200px]"
            >
              Next hand
            </button>
          </div>
          <AgentRead table={table} />
          <OpenAgentBetNote trace={table.finishedHand?.openAgentBet ?? null} />
        </>
      );
  }
}

export function SparringTab(): ReactElement {
  const table = useSyncExternalStore(sparring.subscribe, sparring.getView);
  useWarmDeviceModel();
  const [pace, setPace] = useState<Pace>('slow');
  const [hints, setHints] = useState(false);
  const [lineupOpen, setLineupOpen] = useState(false);
  const lineupOpener = useRef<HTMLButtonElement | null>(null);

  const sessionBb = table.sessionNet / BIG_BLIND;
  const coach = useMemo(() => coachRequest(table.finishedHand), [table.finishedHand]);
  const closeLineup = useCallback(() => {
    setLineupOpen(false);
    restoreFocusOnClose(lineupOpener.current, queueMicrotask);
  }, []);

  // Enter deals the next hand unless a focused button is already handling the key or the lineup dialog is open.
  const onKey = useEffectEvent((event: KeyboardEvent): void => {
    if (
      event.key === 'Enter' &&
      table.phase === 'handFinished' &&
      !lineupOpen &&
      !(event.target instanceof Element && event.target.closest('button, select, input, textarea, a, summary'))
    ) {
      sparring.nextHand();
    }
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
    <div className="play-table-session" data-table-phase={table.phase} data-adaptive={table.adaptiveEnabled ? 'on' : 'off'}>
      <PageTitle
        title={`Hand ${String(table.handNumber)}`}
        meta={
          <>
            {table.sessionHands > 0 && (
              <Chip tone={sessionBb > 0 ? 'gain' : sessionBb < 0 ? 'loss' : 'plain'}>
                {formatSignedBb(sessionBb)} chips
                <span className="text-chalk-mute">·</span>
                <span className="text-chalk-soft">{handsText(table.sessionHands)}</span>
              </Chip>
            )}
            {table.agentPolicy === 'style' ? (
              <span className="inline-flex items-center gap-0.5">
                <Toggle
                  label="Adaptive"
                  checked={table.adaptiveEnabled}
                  onChange={(on) => {
                    sparring.setAdaptiveEnabled(on);
                  }}
                  chip={<AdaptiveStatus table={table} />}
                />
                <AdaptiveHelp table={table} />
              </span>
            ) : (
              <OpenAgentStatus table={table} />
            )}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm font-semibold text-chalk-soft">
              Players
              <select
                aria-label="Players at the table, including you"
                className="field-select min-h-11 w-auto"
                value={table.nextTableSize}
                onChange={(event) => sparring.setTableSize(Number(event.target.value))}
              >
                {TABLE_SIZES.map((players) => <option key={players} value={players}>{players}</option>)}
              </select>
            </label>
            {table.nextTableSize !== table.seats.length && (
              <span role="status" className="text-sm text-chalk-soft">{table.nextTableSize} players next hand</span>
            )}
          </div>
        }
      />

      <TableSurface
        seats={table.seats.map((seat, index) => ({
          ...seat,
          highlighted: seat.isTurn,
          twin: twinKind(index === HERO_SEAT ? undefined : table.seatAgents[index - 1]),
        }))}
        heroSeat={HERO_SEAT}
        board={table.board}
        pot={table.pot}
        bigBlind={BIG_BLIND}
        finished={table.phase === 'handFinished'}
      />

      {/* On a phone the action buttons stick just above the tab bar, so a decision never needs a scroll. */}
      <div
        aria-live="polite"
        className={`${table.phase === 'heroTurn' ? 'max-md:sticky max-md:bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+8px)] max-md:z-30' : ''} mx-auto mt-3 min-h-[116px] max-w-[740px]`}
      >
        {table.problem !== null && <p className="mb-3 text-center text-[14px] text-loss">{table.problem}</p>}
        <PhaseDock table={table} hints={hints} />
      </div>

      <div className="table-secondary-controls flex flex-wrap items-center gap-3">
        <div className="min-w-0 max-w-full">
          <Segmented
            label="Agent policy"
            options={TABLE_AGENT_POLICY_OPTIONS}
            value={table.pendingAgentPolicy ?? table.agentPolicy}
            compact
            onChange={(policy) => {
              sparring.setAgentPolicy(policy);
            }}
          />
          <details className="max-w-[300px] text-[13px] text-chalk-soft">
            <summary className="w-fit cursor-pointer rounded px-1.5 py-2 font-semibold text-chalk">Compare agents</summary>
            <dl className="grid gap-2 rounded-[9px] border border-hair bg-panel-2 px-3 py-2.5">
              {TABLE_AGENT_POLICY_OPTIONS.map((option) => (
                <div key={option.value}>
                  <dt className="font-semibold text-chalk">{option.label}</dt>
                  <dd>{option.description}</dd>
                </div>
              ))}
            </dl>
            <p className="my-2 px-1">All three Open agents use these predictions to size opening bets after the flop.</p>
          </details>
        </div>
        <Button
          aria-haspopup="dialog"
          aria-label="Agents and Style Twins"
          aria-expanded={lineupOpen}
          onClick={(event) => {
            lineupOpener.current = event.currentTarget;
            setLineupOpen(true);
          }}
        >
          <Users size={15} aria-hidden="true" />
          <span className="sm:hidden">Agents</span>
          <span className="hidden sm:inline">Agents &amp; Style Twins</span>
        </Button>
        <Toggle label="Hints" checked={hints} onChange={setHints} />
        <Segmented
          label="Pace"
          options={PACE_OPTIONS}
          value={pace}
          compact
          onChange={(next) => {
            setPace(next);
            sparring.setPace(next);
          }}
        />
      </div>

      <div className="mx-auto mt-5 max-w-[980px]">
        <HandCoach request={coach} />
      </div>

      {table.phase === 'handFinished' && table.review.length > 0 && (
        <div className="mx-auto mt-5 max-w-[980px]">
          <Sheet title="Hand Review">
            <DecisionList decisions={table.review} />
          </Sheet>
        </div>
      )}

      {lineupOpen && <OpponentLineupModal table={table} onClose={closeLineup} />}
    </div>
  );
}
