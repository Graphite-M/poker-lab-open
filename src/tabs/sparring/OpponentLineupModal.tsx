import { RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ReactElement } from 'react';
import {
  cloneOpponentsFromPokerStars,
  MIN_CHANCES_SHOWN,
  readSummaryOf,
  SAMPLE_POKERSTARS_PACKS,
  styleLabelOf,
  type ClonedOpponentProfile,
  type ObservedPct,
  type SamplePokerStarsPack,
} from '../../analysis/opponents';
import {
  isDemoTwin,
  loadClonedOpponents,
  removeClonedOpponent,
  upsertClonedOpponents,
  type SeatAgentConfig,
} from '../../storage/opponentStore';
import { AGENT_NAME, skippedSentence } from '../../text/en';
import { InfoTip } from '../../ui/InfoTip';
import { Button, Chip, IconButton, Segmented, Toggle } from '../../ui/primitives';
import { PlayChipsLine } from '../../ui/PlayChipsNotice';
import { DEFAULT_SEAT_AGENTS, sparring, TABLE_AGENT_POLICY_OPTIONS, type TableView } from './session';
import { closeOnEscape, containTabFocus } from './modalFocus';

type ModalTab = 'seats' | 'clone';

/** The PokerStars import flow, one explicit state at a time. */
export type CloneState =
  | { status: 'idle' }
  | { status: 'parsing'; source: string }
  | { status: 'ready'; source: string; found: ClonedOpponentProfile[]; skipped: string }
  | { status: 'error'; message: string };

const TAB_OPTIONS: readonly { value: ModalTab; label: string }[] = [
  { value: 'seats', label: 'Table Seats' },
  { value: 'clone', label: 'Build a Style Twin' },
];

const SEAT_NUMBERS = [1, 2, 3, 4, 5] as const;
type SeatNumber = (typeof SEAT_NUMBERS)[number];

const SEAT_OPTIONS: readonly { value: `${SeatNumber}`; label: string }[] = SEAT_NUMBERS.map((seat) => ({
  value: `${String(seat)}` as `${SeatNumber}`,
  label: `Seat ${String(seat)}`,
}));

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not(:disabled)',
  'input:not([type="hidden"]):not(:disabled)',
  'select:not(:disabled)',
  'textarea:not(:disabled)',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function visibleFocusablesIn(panel: HTMLElement | null): HTMLElement[] {
  if (panel === null) return [];
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.tabIndex < 0 || element.closest('[hidden], [inert], [aria-hidden="true"]') !== null) return false;
    const style = window.getComputedStyle(element);
    return element.getClientRects().length > 0 && style.visibility !== 'hidden' && style.visibility !== 'collapse';
  });
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const handsText = (hands: number): string => `${String(hands)} ${hands === 1 ? 'hand' : 'hands'}`;

/** Select value for a seat: a classic preset by its index in the default table, or a twin by id. */
function seatValue(config: SeatAgentConfig): string {
  if (config.kind === 'twin') return `twin:${config.twinId}`;
  const exact = DEFAULT_SEAT_AGENTS.findIndex(
    (preset) => preset.kind === 'preset' && preset.style === config.style && preset.name === config.name,
  );
  const byStyle = DEFAULT_SEAT_AGENTS.findIndex((preset) => preset.kind === 'preset' && preset.style === config.style);
  return `preset:${String(exact >= 0 ? exact : Math.max(0, byStyle))}`;
}

function styleOf(config: SeatAgentConfig): string {
  return config.kind === 'twin' ? config.styleLabel : AGENT_NAME[config.style];
}

/** First seat still held by a preset agent, so new twins fill the table before replacing other twins. */
function firstOpenSeat(agents: readonly SeatAgentConfig[]): SeatNumber {
  const index = agents.findIndex((agent) => agent.kind === 'preset');
  return SEAT_NUMBERS[index >= 0 ? index : 0] ?? 1;
}

interface StatBarProps {
  label: string;
  value: ObservedPct;
  /** Chances the share is measured on; undefined for twins saved before chances were recorded. */
  chances: number | undefined;
}

/** One share of a twin, with its sample size; a dash when the player never had the chance, no bar when too few. */
function StatBar({ label, value, chances }: StatBarProps): ReactElement {
  const enough = value !== null && (chances === undefined || chances >= MIN_CHANCES_SHOWN);
  const share = value === null ? 0 : Math.min(100, Math.max(0, Math.round(value)));
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)_auto] items-center gap-3">
      <span className="text-[12px] font-semibold text-chalk-soft">{label}</span>
      {enough ? (
        <span className="stat-track" aria-hidden="true">
          <span className="stat-fill" style={{ width: `${String(share)}%` }} />
        </span>
      ) : (
        <span className="text-[12px] text-chalk-mute">Not enough hands</span>
      )}
      <span className="tabular text-right text-[12px] font-semibold text-chalk">
        {enough ? `${String(share)}%` : '—'}
        {chances !== undefined && <span className="ml-1.5 font-medium text-chalk-mute">of {chances}</span>}
      </span>
    </div>
  );
}

interface OpponentCardProps {
  opponent: ClonedOpponentProfile;
  seatedAt: number | null;
  targetSeat: SeatNumber;
  onSeat: (opponent: ClonedOpponentProfile) => void;
  onRemove?: (opponent: ClonedOpponentProfile) => void;
}

function OpponentCard({ opponent, seatedAt, targetSeat, onSeat, onRemove }: OpponentCardProps): ReactElement {
  return (
    <li data-twin-id={opponent.id} className="min-w-0 rounded-[12px] border border-hair bg-panel-2 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 max-w-full truncate text-[15px] font-semibold text-chalk" title={opponent.name}>
            {opponent.name}
          </span>
          <Chip tone="accent">{styleLabelOf(opponent)}</Chip>
          {opponent.source === 'sample_pack' && <Chip>Synthetic demo</Chip>}
          <span className="tabular text-[12.5px] font-semibold text-chalk-mute">{handsText(opponent.handsObserved)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {seatedAt !== null && <Chip tone="gain">Seat {seatedAt}</Chip>}
          <Button
            tone="emerald"
            className="min-h-[32px]! text-[13px]!"
            onClick={() => {
              onSeat(opponent);
            }}
          >
            Seat at Table {targetSeat}
          </Button>
          {onRemove !== undefined && (
            <IconButton
              label={`Remove ${opponent.name}`}
              size={32}
              onClick={() => {
                onRemove(opponent);
              }}
            >
              <Trash2 size={14} aria-hidden="true" />
            </IconButton>
          )}
        </div>
      </div>
      <div className="mt-3.5 grid gap-2">
        <StatBar label="Hands played" value={opponent.stats.handsPlayedPct} chances={opponent.stats.chances?.handsPlayed} />
        <StatBar label="Bets when checked to" value={opponent.stats.postFlopBetPct} chances={opponent.stats.chances?.postFlopBet} />
        <StatBar label="Calls a bet" value={opponent.stats.callDownPct} chances={opponent.stats.chances?.callDown} />
      </div>
      <p className="mt-3 text-pretty text-[13px] text-chalk-soft">{readSummaryOf(opponent)}</p>
    </li>
  );
}

interface OpponentLineupModalProps {
  table: TableView;
  onClose: () => void;
}

/** Table lineup and Style Twins built from PokerStars hand histories, in one dialog. */
export function OpponentLineupModal({ table, onClose }: OpponentLineupModalProps): ReactElement {
  const [tab, setTab] = useState<ModalTab>('seats');
  const [saved, setSaved] = useState<ClonedOpponentProfile[]>(loadClonedOpponents);
  const [clone, setClone] = useState<CloneState>({ status: 'idle' });
  const [pasted, setPasted] = useState('');
  const [targetSeat, setTargetSeat] = useState<SeatNumber>(() => firstOpenSeat(table.seatAgents));
  const fileInput = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const runId = useRef(0);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      closeOnEscape(event, onClose);
      if (event.key !== 'Tab') return;
      const panel = dialog.current;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      containTabFocus(event, visibleFocusablesIn(panel), active, panel);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      // Any parse still queued belongs to a closed dialog.
      runId.current += 1;
    };
  }, [onClose]);

  const seatOf = (twinId: string): number | null => {
    const index = table.seatAgents.findIndex((agent) => agent.kind === 'twin' && agent.twinId === twinId);
    return index >= 0 ? index + 1 : null;
  };

  const scan = (text: string, source: string, origin: 'pokerstars' | 'sample_pack'): void => {
    if (text.trim() === '') {
      setClone({ status: 'error', message: 'Paste a hand history first.' });
      return;
    }
    runId.current += 1;
    const run = runId.current;
    setClone({ status: 'parsing', source });
    // Yield one frame so the parsing state paints before the synchronous parse.
    window.setTimeout(() => {
      if (run !== runId.current) return;
      try {
        const result = cloneOpponentsFromPokerStars(text, { source: origin });
        const skipped = skippedSentence(result.skipped);
        if (result.profiles.length === 0) {
          // Say why: a history whose hands were all skipped is not the same as text that holds no hands.
          setClone({
            status: 'error',
            message:
              skipped !== ''
                ? `No players found. ${skipped}`
                : 'No hands found. Paste an English hand history (.txt).',
          });
          return;
        }
        setClone({ status: 'ready', source, found: result.profiles, skipped });
      } catch (error) {
        setClone({ status: 'error', message: `Could not read hands: ${reasonOf(error)}` });
      }
    }, 0);
  };

  const scanPack = (pack: SamplePokerStarsPack): void => {
    scan(pack.text, pack.title, 'sample_pack');
  };

  const readFile = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file === undefined) return;
    try {
      const text = await file.text();
      setPasted(text);
      scan(text, file.name, 'pokerstars');
    } catch (error) {
      setClone({ status: 'error', message: `Could not read file: ${reasonOf(error)}` });
    }
  };

  const seatTwin = (opponent: ClonedOpponentProfile): void => {
    const merged = upsertClonedOpponents([opponent]);
    setSaved(merged);
    sparring.setSeatAgent(targetSeat, opponent);
    const lineup = sparring.seatAgents;
    const next = lineup.findIndex((agent, index) => index + 1 !== targetSeat && agent.kind === 'preset');
    if (next >= 0) setTargetSeat(SEAT_NUMBERS[next] ?? targetSeat);
  };

  const saveAll = (found: readonly ClonedOpponentProfile[]): void => {
    setSaved(upsertClonedOpponents(found));
  };

  const removeTwin = (opponent: ClonedOpponentProfile): void => {
    setSaved(removeClonedOpponent(opponent.id));
  };

  const changeSeat = (seat: number, value: string): void => {
    const [kind, key] = value.split(':');
    if (kind === 'preset') {
      const preset = DEFAULT_SEAT_AGENTS[Number(key)];
      if (preset !== undefined) sparring.setSeatAgent(seat, preset);
      return;
    }
    const twin = saved.find((entry) => entry.id === key);
    if (twin !== undefined) sparring.setSeatAgent(seat, twin);
  };

  const savedIds = new Set(saved.map((entry) => entry.id));
  const found = clone.status === 'ready' ? clone.found : [];
  const foundIds = new Set(found.map((entry) => entry.id));
  const unsavedFound = found.filter((entry) => !savedIds.has(entry.id));
  const savedOnly = saved.filter((entry) => !foundIds.has(entry.id));

  return (
    <div
      className="modal-scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lineup-title"
        tabIndex={-1}
        data-clone-state={clone.status}
        data-lineup-tab={tab}
        className="modal-panel animate-settle p-5 text-chalk sm:p-6"
      >
        <header className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="lineup-title" className="text-[20px] font-semibold leading-tight tracking-[-0.02em]">
            Agents &amp; Style Twins
          </h2>
          <div className="flex items-center gap-3">
            {table.agentPolicy !== 'style' && (
              <InfoTip term="open table agents">
                Preset seats use the selected open policy. Style Twins keep their fixed profile. Preset style choices stay saved for Style mode.
              </InfoTip>
            )}
            <Segmented label="Section" options={TAB_OPTIONS} value={tab} onChange={setTab} compact />
            <IconButton label="Close" size={32} autoFocus onClick={onClose}>
              <X size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </header>

        {tab === 'seats' && (
          <section aria-label="Table Seats" className="mt-5">
            <ol className="grid grid-cols-[minmax(0,1fr)] gap-2">
              {table.seatAgents.map((agent, index) => {
                const seat = index + 1;
                const value = seatValue(agent);
                const twinHands =
                  agent.kind === 'twin' ? saved.find((entry) => entry.id === agent.twinId)?.handsObserved : undefined;
                const orphanTwin = agent.kind === 'twin' && !savedIds.has(agent.twinId);
                const playingName = table.seats[seat]?.name ?? agent.name;
                return (
                  <li
                    key={seat}
                    data-seat={seat}
                    data-seat-kind={agent.kind}
                    className="grid grid-cols-1 items-center gap-3 rounded-[10px] border border-hair bg-panel-2 px-4 py-3 sm:grid-cols-[64px_1fr_auto]"
                  >
                    <span className="label">Seat {seat}</span>
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="min-w-0 max-w-full truncate text-[14.5px] font-semibold" title={playingName}>
                        {playingName}
                      </span>
                      {agent.kind === 'preset' && table.agentPolicy !== 'style' ? (
                        <Chip tone="accent">Saved style · {styleOf(agent)}</Chip>
                      ) : !agent.name.startsWith(styleOf(agent)) && <Chip tone="accent">{styleOf(agent)}</Chip>}
                      <Chip tone={agent.kind === 'twin' ? 'gain' : 'plain'}>
                        {agent.kind === 'twin' ? 'Style Twin · keeps its style' : table.agentPolicy === 'style' ? 'Preset agent' : 'Open agent'}
                      </Chip>
                      {agent.kind === 'twin' && (
                        <InfoTip term="a Style Twin">
                          Built from how often {agent.name} entered pots, raised, bet and called
                          {twinHands === undefined ? '' : ` in ${handsText(twinHands)}`}. It copies that style, not the person, and it does not
                          change while you play.
                        </InfoTip>
                      )}
                      {isDemoTwin(agent) && <Chip>Synthetic demo</Chip>}
                      {twinHands !== undefined && (
                        <span className="tabular text-[12.5px] font-semibold text-chalk-mute">{handsText(twinHands)}</span>
                      )}
                    </div>
                    <label className="min-w-0">
                      <span className="sr-only">Agent for Seat {seat}</span>
                      <select
                        className="field-select w-full sm:w-[220px]"
                        value={value}
                        onChange={(event) => {
                          changeSeat(seat, event.target.value);
                        }}
                      >
                        <optgroup label={table.agentPolicy === 'style' ? 'Agents' : 'Saved Style presets'}>
                          {DEFAULT_SEAT_AGENTS.map((preset, presetIndex) => (
                            <option key={preset.name} value={`preset:${String(presetIndex)}`}>
                              {table.agentPolicy === 'style' ? preset.name : `Style slot · ${preset.name}`}
                            </option>
                          ))}
                        </optgroup>
                        {(saved.length > 0 || orphanTwin) && (
                          <optgroup label="Style Twins">
                            {orphanTwin && <option value={value}>{agent.name}</option>}
                            {saved.map((entry) => (
                              <option key={entry.id} value={`twin:${entry.id}`}>
                                {entry.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                    </label>
                  </li>
                );
              })}
            </ol>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-5">
              {table.agentPolicy === 'style' ? (
                <Toggle
                  label="Adaptive Agents"
                  checked={table.adaptiveEnabled}
                  onChange={(on) => {
                    sparring.setAdaptiveEnabled(on);
                  }}
                />
              ) : (
                <span className="text-[13px] text-chalk-soft">
                  {TABLE_AGENT_POLICY_OPTIONS.find((option) => option.value === table.agentPolicy)?.label ?? 'Open policy'}
                  {table.pendingAgentPolicy === null ? ' active' : ' active until next hand'}
                </span>
              )}
              <div className="flex flex-wrap gap-2">
                {table.agentPolicy === 'style' ? (
                  <Button
                    disabled={table.adaptationSummary.handsTracked === 0}
                    onClick={() => {
                      sparring.resetAdaptation();
                    }}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Reset Read
                  </Button>
                ) : (
                  <Button
                    disabled={table.agentResponses === 0 && table.agentPolicyDecisions === 0}
                    onClick={() => {
                      sparring.resetAgentLearning();
                    }}
                  >
                    <RotateCcw size={14} aria-hidden="true" />
                    Reset learning
                  </Button>
                )}
                <Button
                  onClick={() => {
                    sparring.resetLineup();
                    setTargetSeat(1);
                  }}
                >
                  Reset Table
                </Button>
              </div>
            </div>
          </section>
        )}

        {tab === 'clone' && (
          <section aria-label="Build a Style Twin" className="mt-5">
            <p className="mb-2 max-w-[60ch] text-[13.5px] text-chalk-soft">
              A Style Twin is built from how often a player enters pots, raises, bets and calls. It copies a playing style,
              not the person.
            </p>
            <PlayChipsLine className="mb-4" />
            <div className="flex flex-wrap gap-2">
              {SAMPLE_POKERSTARS_PACKS.map((pack) => (
                <Button
                  key={pack.id}
                  data-pack={pack.id}
                  disabled={clone.status === 'parsing'}
                  onClick={() => {
                    scanPack(pack);
                  }}
                >
                  {pack.title}
                </Button>
              ))}
            </div>

            <label className="mt-4 block">
              <span className="sr-only">Hand history text</span>
              <textarea
                value={pasted}
                onChange={(event) => {
                  setPasted(event.target.value);
                }}
                spellCheck={false}
                rows={5}
                placeholder="Paste hand history text"
                className="block w-full resize-y rounded-[10px] border border-hair-2 bg-panel-2 px-3.5 py-3 font-mono text-[12.5px] leading-relaxed text-chalk outline-none placeholder:text-chalk-mute focus:border-white/30"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <input
                ref={fileInput}
                type="file"
                accept=".txt,text/plain"
                hidden
                onChange={(event) => {
                  void readFile(event);
                }}
              />
              <Button
                disabled={clone.status === 'parsing'}
                onClick={() => {
                  fileInput.current?.click();
                }}
              >
                <Upload size={14} aria-hidden="true" />
                Upload .txt
              </Button>
              <Button
                tone="emerald"
                disabled={clone.status === 'parsing' || pasted.trim() === ''}
                onClick={() => {
                  scan(pasted, 'Pasted hands', 'pokerstars');
                }}
              >
                Scan Players
              </Button>
              {clone.status === 'parsing' && (
                <span role="status" className="flex items-center gap-2 text-[13px] text-chalk-soft">
                  <span className="animate-shimmer h-1.5 w-1.5 rounded-full bg-emerald" aria-hidden="true" />
                  Scanning {clone.source}
                </span>
              )}
              {clone.status === 'error' && (
                <span role="alert" className="text-[13px] text-loss">
                  {clone.message}
                </span>
              )}
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hair pt-5">
              <Segmented
                label="Target seat"
                options={SEAT_OPTIONS}
                value={`${String(targetSeat)}` as `${SeatNumber}`}
                compact
                onChange={(next) => {
                  setTargetSeat(Number(next) as SeatNumber);
                }}
              />
              {unsavedFound.length > 0 && (
                <Button
                  onClick={() => {
                    saveAll(unsavedFound);
                  }}
                >
                  Save all Style Twins
                </Button>
              )}
            </div>

            {clone.status === 'ready' && (
              <section aria-labelledby="clone-found" className="mt-5">
                <h3 id="clone-found" className="mb-3 flex items-center gap-2 text-[15px] font-semibold">
                  Players found
                  <Chip>{clone.found.length}</Chip>
                </h3>
                {clone.skipped !== '' && (
                  <p role="status" className="mb-3 text-[13px] text-chalk-soft">
                    {clone.skipped}
                  </p>
                )}
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
                  {clone.found.map((opponent) => (
                    <OpponentCard
                      key={opponent.id}
                      opponent={opponent}
                      seatedAt={seatOf(opponent.id)}
                      targetSeat={targetSeat}
                      onSeat={seatTwin}
                    />
                  ))}
                </ul>
              </section>
            )}

            {savedOnly.length > 0 && (
              <section aria-labelledby="clone-saved" className="mt-6">
                <h3 id="clone-saved" className="mb-3 flex items-center gap-2 text-[15px] font-semibold">
                  Saved Style Twins
                  <Chip>{savedOnly.length}</Chip>
                </h3>
                <ul className="grid grid-cols-[minmax(0,1fr)] gap-2.5">
                  {savedOnly.map((opponent) => (
                    <OpponentCard
                      key={opponent.id}
                      opponent={opponent}
                      seatedAt={seatOf(opponent.id)}
                      targetSeat={targetSeat}
                      onSeat={seatTwin}
                      onRemove={removeTwin}
                    />
                  ))}
                </ul>
              </section>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
