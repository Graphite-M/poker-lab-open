import { Info } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { RANK_SYMBOLS, makeCard, type Card } from '../core/cards';
import { combosOf } from '../core/hands';
import type { MadeHand } from '../core/madeHand';
import { preflopAdvice, type OpenSeat, type PreflopAction } from '../core/schema';
import { MADE_NAME, MADE_RULE, POSITION_NAME, formatPercent, handClassCellLabel, handClassName } from '../text/en';
import { PlayingCard } from '../ui/PlayingCard';
import { Chip, Segmented, Sheet, TABLE, type SegmentedOption } from '../ui/primitives';

type View = OpenSeat | 'raised';

const RANKS = [...RANK_SYMBOLS].reverse();
const TOTAL_COMBOS = 1326;
const MADE_ORDER: readonly MadeHand[] = ['strong', 'topPair', 'weakPair', 'draw', 'nothing'];

const CELL_TONE: Record<PreflopAction, string> = {
  raise: 'range-raise',
  call: 'range-call',
  check: 'range-fold',
  fold: 'range-fold',
};

const ACTION_BADGE: Record<PreflopAction, { label: string; raisedLabel: string; tone: 'loss' | 'gain' | 'plain' }> = {
  raise: { label: 'Raise', raisedLabel: 'Re-raise', tone: 'loss' },
  call: { label: 'Call', raisedLabel: 'Call', tone: 'gain' },
  check: { label: 'Check', raisedLabel: 'Check', tone: 'plain' },
  fold: { label: 'Fold', raisedLabel: 'Fold', tone: 'plain' },
};

const DISCIPLINE: readonly string[] = [
  'Play in short sessions with a clear goal, such as one position or one drill.',
  'Review your biggest mistakes after each session.',
  'Cap sessions at 90 minutes, then take a break.',
  'Stop practicing when you are tired or frustrated.',
  'Replay the same spot until the plan feels automatic.',
];

/** 6-max seat positions around a mini oval table glyph. */
const GLYPH_SEATS: readonly { cx: number; cy: number }[] = [
  { cx: 4.5, cy: 4.8 }, // UTG (early)
  { cx: 12, cy: 2.5 }, // HJ (middle)
  { cx: 19.5, cy: 4.8 }, // CO (late)
  { cx: 19.5, cy: 11.2 }, // BTN (late)
  { cx: 12, cy: 13.5 }, // SB
  { cx: 4.5, cy: 11.2 }, // BB
];

/** Mini 6-max position indicator glyph. */
function PositionGlyph({ view }: { view: View }): ReactElement {
  const active = view === 'early' ? [0] : view === 'middle' ? [1] : view === 'late' ? [2, 3] : [3];
  const raiser = view === 'raised' ? 0 : -1;
  return (
    <svg viewBox="0 0 24 16" width="18" height="12" aria-hidden="true" className="shrink-0">
      <rect x="3.5" y="2.5" width="17" height="11" rx="5.5" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.25" />
      {GLYPH_SEATS.map((seat, index) => {
        const isActive = active.includes(index);
        const isRaiser = index === raiser;
        return (
          <circle
            key={index}
            cx={seat.cx}
            cy={seat.cy}
            r={isActive || isRaiser ? 2.2 : 1.3}
            fill={isActive ? 'var(--color-emerald)' : isRaiser ? 'var(--color-crimson)' : 'currentColor'}
            fillOpacity={isActive || isRaiser ? 1 : 0.4}
          />
        );
      })}
    </svg>
  );
}

const VIEWS: readonly SegmentedOption<View>[] = [
  { value: 'early', label: 'Early', icon: <PositionGlyph view="early" /> },
  { value: 'middle', label: 'Middle', icon: <PositionGlyph view="middle" /> },
  { value: 'late', label: 'Late', icon: <PositionGlyph view="late" /> },
  { value: 'raised', label: 'Facing Raise', icon: <PositionGlyph view="raised" /> },
];

/** Hand class of a grid cell: pairs on the diagonal, suited above it, offsuit below. */
function cellClass(row: number, column: number): string {
  const first = RANKS[Math.min(row, column)] ?? '';
  const second = RANKS[Math.max(row, column)] ?? '';
  if (row === column) return first + second;
  return first + second + (row < column ? 's' : 'o');
}

/** Two representative cards for a hand class (e.g. AKs → A♠ K♠, AKo → A♠ K♥, AA → A♠ A♥). */
function sampleCardsForClass(handClass: string): readonly [Card, Card] {
  const r1 = RANK_SYMBOLS.indexOf(handClass.charAt(0));
  const r2 = RANK_SYMBOLS.indexOf(handClass.charAt(1));
  const suited = handClass.endsWith('s');
  return [makeCard(Math.max(0, r1), 0), makeCard(Math.max(0, r2), suited ? 0 : 1)];
}

const adviceFor = (handClass: string, view: View): PreflopAction =>
  view === 'raised' ? preflopAdvice(handClass, 'late', 'facingRaise') : preflopAdvice(handClass, view, 'unopened');

const GRID = Array.from(RANKS.keys(), (row) => Array.from(RANKS.keys(), (column) => cellClass(row, column)));
export const STARTING_HAND_CLASSES = GRID.flat();

export function handShareLabel(view: View): string {
  return view === 'raised' ? 'Hands to continue vs a raise' : `Hands to play from ${POSITION_NAME[view]}`;
}

export function handChartLabel(view: View, share: number): string {
  const recommendation = view === 'raised' ? 'recommended to continue against a raise' : `recommended from ${POSITION_NAME[view]}`;
  return `Starting hand chart: ${formatPercent(share)} of all starting hand combinations are ${recommendation}.`;
}

function shareByAction(view: View): { raise: number; call: number; played: number } {
  let raise = 0;
  let call = 0;
  for (const handClass of GRID.flat()) {
    const action = adviceFor(handClass, view);
    const combos = combosOf(handClass);
    if (action === 'raise') raise += combos;
    else if (action === 'call') call += combos;
  }
  return { raise: raise / TOTAL_COMBOS, call: call / TOTAL_COMBOS, played: (raise + call) / TOTAL_COMBOS };
}

function Legend({ view }: { view: View }): ReactElement {
  const swatch = 'inline-block h-2.5 w-2.5 rounded-[3px] shrink-0';
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px] text-chalk-soft">
      <li className="flex items-center gap-1.5">
        <span className={`${swatch} range-raise`} />
        {view === 'raised' ? 'Re-raise' : 'Raise'}
      </li>
      {view === 'raised' && (
        <li className="flex items-center gap-1.5">
          <span className={`${swatch} range-call`} />
          Call
        </li>
      )}
      <li className="flex items-center gap-1.5">
        <span className={`${swatch} range-fold border border-hair-2`} />
        Fold
      </li>
      <li className="flex items-center gap-1.5">
        <span className={`${swatch} range-fold range-pair`} />
        Pairs
      </li>
      <li>Upper right: same suit</li>
      <li>Lower left: different suits</li>
    </ul>
  );
}

function HandInspector({ handClass, view }: { handClass: string; view: View }): ReactElement {
  const action = adviceFor(handClass, view);
  const badge = ACTION_BADGE[action];
  const cards = sampleCardsForClass(handClass);
  const combos = combosOf(handClass);
  const raisePct = action === 'raise' ? 100 : 0;
  const callPct = action === 'call' ? 100 : 0;
  const foldPct = action === 'fold' || action === 'check' ? 100 : 0;

  return (
    <div className="rounded-[12px] border border-hair bg-panel-2 p-5">
      <div className="flex items-center justify-between gap-3">
        <span className="label">Selected hand</span>
        <Chip tone={badge.tone}>{view === 'raised' ? badge.raisedLabel : badge.label}</Chip>
      </div>

      <div className="mt-4 flex items-center gap-4">
        <div className="flex shrink-0 items-center gap-2">
          <PlayingCard card={cards[0]} size="md" />
          <PlayingCard card={cards[1]} size="md" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[20px] font-semibold leading-tight tracking-[-0.02em] text-chalk">{handClassName(handClass)}</p>
          <p className="tabular mt-2 text-[13px] text-chalk-soft">
            {String(combos)} {combos === 1 ? 'combination' : 'combinations'}
          </p>
        </div>
      </div>

      <div className="mt-5">
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[.06]">
          {raisePct > 0 && <span className="h-full bg-crimson-btn" style={{ width: `${String(raisePct)}%` }} />}
          {callPct > 0 && <span className="h-full bg-emerald-btn" style={{ width: `${String(callPct)}%` }} />}
          {foldPct > 0 && <span className="h-full bg-ash" style={{ width: `${String(foldPct)}%` }} />}
        </div>
        <div className="tabular mt-2 flex items-center justify-between text-[12px] font-semibold">
          <span className={raisePct > 0 ? 'text-chalk' : 'text-chalk-mute'}>
            {view === 'raised' ? 'Re-raise' : 'Raise'} {String(raisePct)}%
          </span>
          {view === 'raised' && (
            <span className={callPct > 0 ? 'text-gain' : 'text-chalk-mute'}>Call {String(callPct)}%</span>
          )}
          <span className={foldPct > 0 ? 'text-chalk-soft' : 'text-chalk-mute'}>Fold {String(foldPct)}%</span>
        </div>
      </div>
    </div>
  );
}

const SECTION = 'mt-8 border-t border-hair pt-7';
const HEADING = 'mb-4 text-[18px] font-semibold leading-tight tracking-[-0.015em] text-chalk';
const PROSE = 'max-w-[62ch] space-y-2.5 text-[14.5px] leading-relaxed text-chalk-soft';

export function SchemasTab(): ReactElement {
  const [view, setView] = useState<View>('early');
  const [inspected, setInspected] = useState<string>('AKs');
  const [rulesOpen, setRulesOpen] = useState(false);

  const share = shareByAction(view);

  return (
    <Sheet title="Starting Hands">
      <section aria-labelledby="schema-preflop">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h3 id="schema-preflop" className="text-[18px] font-semibold leading-tight tracking-[-0.015em] text-chalk">
            Before Flop
          </h3>
          <Segmented label="Situation" options={VIEWS} value={view} compact onChange={setView} />
        </div>

        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,600px)_minmax(0,1fr)]">
          <div className="min-w-0">
            <label className="sr-only" htmlFor="starting-hand-picker">
              Choose any of 169 starting hands
            </label>
            <select
              id="starting-hand-picker"
              aria-label="Choose any of 169 starting hands"
              className="field-select mb-2.5 w-full lg:hidden"
              value={inspected}
              onChange={(event) => {
                setInspected(event.target.value);
              }}
            >
              {STARTING_HAND_CLASSES.map((handClass) => (
                <option key={handClass} value={handClass}>
                  {handClassName(handClass)}
                </option>
              ))}
            </select>
            <div
              role="grid"
              aria-label={handChartLabel(view, share.played)}
              className="grid max-w-[600px] grid-cols-13 gap-[3px]"
            >
              {GRID.flatMap((row, rowIndex) =>
                row.map((handClass, colIndex) => {
                  const pair = rowIndex === colIndex;
                  const active = inspected === handClass;
                  return (
                    <button
                      key={handClass}
                      type="button"
                      data-active={active}
                      aria-pressed={active}
                      onMouseEnter={() => {
                        setInspected(handClass);
                      }}
                      onFocus={() => {
                        setInspected(handClass);
                      }}
                      onClick={() => {
                        setInspected(handClass);
                      }}
                      aria-label={handClassName(handClass)}
                      className={`range-cell ${CELL_TONE[adviceFor(handClass, view)]} ${pair ? 'range-pair ring-1 ring-inset ring-white/45' : ''} tabular text-[10px] font-bold !text-white sm:text-[12px] focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-[-2px]`}
                    >
                      {handClassCellLabel(handClass)}
                    </button>
                  );
                }),
              )}
            </div>
          </div>

          <div className="space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="label">{handShareLabel(view)}</p>
                <p className="tabular mt-2 text-[44px] font-semibold leading-none tracking-[-0.03em] text-chalk">
                  {formatPercent(share.played)}
                </p>
              </div>
              <button
                type="button"
                aria-expanded={rulesOpen}
                aria-label="Before-flop rules"
                title="Before-flop rules"
                onClick={() => {
                  setRulesOpen((open) => !open);
                }}
                className={`${rulesOpen ? 'border-emerald text-gain' : 'border-hair-2 text-chalk-soft hover:border-white/25 hover:text-chalk'} inline-flex h-8 w-8 items-center justify-center rounded-[8px] border bg-panel-2 transition-colors`}
              >
                <Info size={16} aria-hidden="true" />
              </button>
            </div>

            <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/[.06]">
              {share.raise > 0 && <span className="h-full bg-crimson-btn" style={{ width: `${String(share.raise * 100)}%` }} />}
              {share.call > 0 && <span className="h-full bg-emerald-btn" style={{ width: `${String(share.call * 100)}%` }} />}
            </div>

            <Legend view={view} />

            {rulesOpen && (
              <div className="animate-settle space-y-2 rounded-[10px] border border-hair-2 bg-panel-2 p-4 text-[13.5px] leading-relaxed text-chalk-soft">
                {view === 'raised' ? (
                  <>
                    <p>Re-raise to three times your opponent&apos;s raise.</p>
                    <p>If they re-raise again, go all in with a pair of aces or kings, call with a pair of queens or ace-king, and fold the rest.</p>
                  </>
                ) : (
                  <>
                    <p>Raise to 30 chips plus 10 chips for each caller ahead of you. Never just call the blind.</p>
                    <p>Small Blind uses the Middle chart. Big Blind checks for free and raises only the Early chart.</p>
                  </>
                )}
              </div>
            )}

            <HandInspector handClass={inspected} view={view} />
          </div>
        </div>
      </section>

      <section aria-labelledby="schema-postflop" className={SECTION}>
        <h3 id="schema-postflop" className={HEADING}>
          After Flop
        </h3>
        <table className={`${TABLE.table} max-w-[860px]`}>
          <thead>
            <tr>
              <th scope="col" className={`${TABLE.head} w-[30%]`}>
                Hand
              </th>
              <th scope="col" className={TABLE.head}>
                Play
              </th>
            </tr>
          </thead>
          <tbody>
            {MADE_ORDER.map((made) => (
              <tr key={made} className={`${TABLE.row} align-top`}>
                <th scope="row" className={`${TABLE.cell} font-semibold text-chalk`}>
                  {MADE_NAME[made]}
                </th>
                <td className="py-2.5 text-chalk-soft">{MADE_RULE[made]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-labelledby="schema-price" className={SECTION}>
        <h3 id="schema-price" className={HEADING}>
          Call Price
        </h3>
        <div className={PROSE}>
          <p>
            Draw odds: count the remaining cards that complete your flush or straight and multiply by 2. Multiply by 4 only with two cards to come and no more betting (all-in).
          </p>
          <p>
            Call price: divide the call amount by the total pot after calling. Facing a 50 bet into 100, calling 50 to win 200 needs you to win 25% of the time.
          </p>
          <p className="font-semibold text-chalk">Call a draw when your draw odds beat the call price.</p>
        </div>
      </section>

      <section aria-labelledby="schema-discipline" className={SECTION}>
        <h3 id="schema-discipline" className={HEADING}>
          Practice Habits
        </h3>
        <ul className={`${PROSE} list-disc pl-5 marker:text-emerald`}>
          {DISCIPLINE.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="schema-words" className={SECTION}>
        <h3 id="schema-words" className={HEADING}>
          Table Basics
        </h3>
        <div className={PROSE}>
          <p>Blinds (5 and 10 chips) are forced starting bets posted before cards are dealt. Every player starts with 1,000 chips.</p>
          <p>The flop deals the first three shared cards, the turn adds a fourth, and the river adds the fifth.</p>
        </div>
      </section>
    </Sheet>
  );
}
