import { RotateCcw } from 'lucide-react';
import { useMemo, useState, type ReactElement } from 'react';
import { RANK_COUNT, RANK_SYMBOLS, SUIT_COUNT, createRng, makeCard, rankOf, suitOf, type Card } from '../core/cards';
import { estimateEquity, type EquityResult } from '../core/equity';
import { callPrice, countOuts, ruleOfTwoAndFour } from '../core/odds';
import { cardName, formatPercent } from '../text/en';
import { CARD_BOX, PlayingCard } from '../ui/PlayingCard';
import { InfoTip } from '../ui/InfoTip';
import { Button, Chip, FeltScene, Segmented, Sheet } from '../ui/primitives';
import { Suit, suitTone } from '../ui/Suit';

const HERO_SLOTS = 2;
const BOARD_SLOTS = 5;
const SLOT_COUNT = HERO_SLOTS + BOARD_SLOTS;
const ITERATIONS = 20000;
/** A fixed seed makes the same cards always show deterministic equity numbers. */
const SIMULATION_SEED = 20261122;
const VALID_BOARD_SIZES = new Set([0, 3, 4, 5]);

const OPPONENT_OPTIONS = ['1', '2', '3', '4', '5'].map((count) => ({ value: count, label: count }));
const SUIT_ORDER = Array.from(Array(SUIT_COUNT).keys());
const RANK_ORDER = Array.from(Array(RANK_COUNT).keys()).reverse();

type Slots = readonly (Card | null)[];

const emptySlots = (): Slots => Array<Card | null>(SLOT_COUNT).fill(null);
const filled = (slots: Slots): Card[] => slots.filter((card): card is Card => card !== null);

function firstEmptyFrom(slots: Slots, start: number): number {
  for (let step = 0; step < SLOT_COUNT; step += 1) {
    const index = (start + step) % SLOT_COUNT;
    if (slots[index] === null) return index;
  }
  return start;
}

interface SlotButtonProps {
  card: Card | null;
  active: boolean;
  size: 'md' | 'lg';
  label: string;
  onPress: () => void;
}

function SlotButton({ card, active, size, label, onPress }: SlotButtonProps): ReactElement {
  const box = CARD_BOX[size];
  return (
    <button
      type="button"
      aria-label={card === null ? `${label}, empty` : `${label}, ${cardName(card)}, remove`}
      aria-pressed={active}
      onClick={onPress}
      className={`${box} ${active ? '-translate-y-0.5 ring-2 ring-emerald' : 'hover:-translate-y-0.5'} shrink-0 transition-transform`}
    >
      {card === null ? (
        <span className={`${box} card-slot block ${active ? 'border-emerald/75! bg-[rgba(46,160,117,.12)]!' : ''}`} />
      ) : (
        <PlayingCard card={card} size={size} />
      )}
    </button>
  );
}

function parseAmount(text: string): number | null {
  const value = Number(text.replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function OddsTab(): ReactElement {
  const [slots, setSlots] = useState<Slots>(emptySlots);
  const [active, setActive] = useState(0);
  const [opponents, setOpponents] = useState('1');
  const [potText, setPotText] = useState('100');
  const [betText, setBetText] = useState('50');

  const hero = filled(slots.slice(0, HERO_SLOTS));
  const board = filled(slots.slice(HERO_SLOTS));
  const taken = new Set(filled(slots));
  const ready = hero.length === HERO_SLOTS && VALID_BOARD_SIZES.has(board.length);

  const result = useMemo<EquityResult | null>(() => {
    const heroCards = filled(slots.slice(0, HERO_SLOTS));
    const boardCards = filled(slots.slice(HERO_SLOTS));
    if (heroCards.length !== HERO_SLOTS || !VALID_BOARD_SIZES.has(boardCards.length)) return null;
    return estimateEquity({
      hero: heroCards,
      board: boardCards,
      knownOpponents: [],
      randomOpponents: Number(opponents),
      iterations: ITERATIONS,
      rng: createRng(SIMULATION_SEED),
    });
  }, [slots, opponents]);

  const outs = ready ? countOuts(hero, board) : 0;
  const cardsToCome = board.length === 3 ? 2 : 1;

  const pot = parseAmount(potText);
  const bet = parseAmount(betText);
  const price = pot !== null && bet !== null && bet > 0 ? callPrice(pot + bet, bet) : null;

  const place = (card: Card): void => {
    const next = slots.map((current, index) => (index === active ? card : current));
    setSlots(next);
    setActive(firstEmptyFrom(next, active));
  };

  const pressSlot = (index: number): void => {
    if (slots[index] !== null) setSlots(slots.map((current, position) => (position === index ? null : current)));
    setActive(index);
  };

  // Only a board that cannot be judged needs words; the empty slots already show what to do first.
  const prompt = hero.length === HERO_SLOTS && !VALID_BOARD_SIZES.has(board.length) ? 'Add 3, 4, or 5 shared cards (or leave the board empty).' : null;
  const rivals = opponents === '1' ? '1 opponent' : `${opponents} opponents`;
  const chips = (value: number): string => String(Math.round(value * 10) / 10);

  const rivalsShare = result === null ? 0 : Math.max(0, 1 - result.win - result.tie);

  return (
    <Sheet
      title="Win Odds"
      actions={
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="label">Opponents</span>
            <Segmented label="Number of opponents" options={OPPONENT_OPTIONS} value={opponents} compact onChange={setOpponents} />
          </div>
          <Button
            onClick={() => {
              setSlots(emptySlots());
              setActive(0);
            }}
          >
            <RotateCcw size={15} aria-hidden="true" />
            Clear
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <FeltScene className="odds-felt">
            <div className="flex flex-col items-center gap-6 px-1 py-5 sm:px-6 sm:py-6">
              <div className="flex flex-col items-center gap-2">
                <span className="label text-chalk-soft!">Board</span>
                <div className="flex gap-1.5 sm:gap-2">
                  {[2, 3, 4, 5, 6].map((index) => (
                    <SlotButton
                      key={index}
                      card={slots[index] ?? null}
                      active={active === index}
                      size="md"
                      label={`Board card ${String(index - 1)}`}
                      onPress={() => {
                        pressSlot(index);
                      }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex flex-col items-center gap-2">
                <span className="label text-chalk-soft!">Your Hand</span>
                <div className="flex gap-2">
                  {[0, 1].map((index) => (
                    <SlotButton
                      key={index}
                      card={slots[index] ?? null}
                      active={active === index}
                      size="lg"
                      label={`Hole card ${String(index + 1)}`}
                      onPress={() => {
                        pressSlot(index);
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
          </FeltScene>

          <div role="group" aria-label="Deck" className="grid grid-cols-13 gap-[4px]">
            {SUIT_ORDER.flatMap((suit) =>
              RANK_ORDER.map((rank) => {
                const card = makeCard(rank, suit);
                const used = taken.has(card);
                const symbol = RANK_SYMBOLS.charAt(rankOf(card));
                const text = symbol === 'T' ? '10' : symbol;
                return (
                  <button
                    key={card}
                    type="button"
                    disabled={used}
                    aria-label={cardName(card)}
                    onClick={() => {
                      place(card);
                    }}
                    className={`${suitTone(suitOf(card))} card-face flex aspect-[5/7] flex-col items-center justify-center rounded-[5px] transition-transform hover:-translate-y-0.5 hover:ring-1 hover:ring-emerald disabled:translate-y-0 disabled:opacity-25 disabled:ring-0`}
                  >
                    <span className={`${text === '10' ? 'tracking-[-0.09em]' : 'tracking-[-0.04em]'} font-sans text-[12px] font-extrabold leading-none sm:text-[14px]`}>
                      {text}
                    </span>
                    <Suit suit={suit} className="mt-[2px] h-[9px] w-[9px] sm:h-[11px] sm:w-[11px]" />
                  </button>
                );
              }),
            )}
          </div>
        </div>

        <aside className="space-y-5">
          <div className="rounded-[12px] border border-hair bg-panel-2 p-5">
            {result === null ? (
              <div className="py-3">
                <p className="label">Win Odds</p>
                <p className="mt-2 text-[44px] font-semibold leading-none tracking-[-0.03em] text-chalk-mute">—</p>
                {prompt !== null && <p className="mt-4 text-[14px] text-chalk-soft">{prompt}</p>}
              </div>
            ) : (
              <div>
                <p className="label flex items-center gap-1">
                  Win Odds
                  <InfoTip term="win odds">
                    Dealt out many times against {rivals} holding random cards, these cards win {formatPercent(result.win)} and split{' '}
                    {formatPercent(result.tie)} of the pots: {formatPercent(result.equity)} of the pot on average. Players call this your equity.
                  </InfoTip>
                </p>
                <p className="tabular mt-2 text-[44px] font-semibold leading-none tracking-[-0.03em] text-chalk">
                  {formatPercent(result.equity)}
                </p>

                <div className="mt-5 flex h-2.5 w-full overflow-hidden rounded-full bg-white/[.06]">
                  {result.win > 0 && <span className="h-full bg-emerald" style={{ width: `${String(result.win * 100)}%` }} />}
                  {result.tie > 0 && <span className="h-full bg-[#6B7A90]" style={{ width: `${String(result.tie * 100)}%` }} />}
                  {rivalsShare > 0 && <span className="h-full bg-ash" style={{ width: `${String(rivalsShare * 100)}%` }} />}
                </div>

                <dl className="mt-4 grid grid-cols-3 gap-3 border-t border-hair pt-4">
                  <div>
                    <dt className="label flex items-center gap-1.5">
                      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-emerald" />
                      Win
                    </dt>
                    <dd className="tabular mt-1.5 text-[22px] font-semibold leading-none text-gain">
                      {formatPercent(result.win)}
                    </dd>
                  </div>
                  <div>
                    <dt className="label flex items-center gap-1.5">
                      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#6B7A90]" />
                      Split
                    </dt>
                    <dd className="tabular mt-1.5 text-[22px] font-semibold leading-none text-chalk">
                      {formatPercent(result.tie)}
                    </dd>
                  </div>
                  <div>
                    <dt className="label flex items-center gap-1.5">
                      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-ash" />
                      Opponents
                    </dt>
                    <dd className="tabular mt-1.5 text-[22px] font-semibold leading-none text-chalk-soft">
                      {formatPercent(rivalsShare)}
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {ready && outs > 0 && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-hair pt-4 text-[14px] text-chalk-soft">
                <span>
                  Flush or straight draw:{' '}
                  <strong className="font-semibold text-chalk">
                    {String(outs)} {outs === 1 ? 'improving card' : 'improving cards'}
                  </strong>
                </span>
                <span className="tabular font-semibold text-gain">
                  {String(ruleOfTwoAndFour(outs, 1))}%{cardsToCome === 2 ? ` / ${String(ruleOfTwoAndFour(outs, 2))}%` : ''}
                </span>
              </div>
            )}
          </div>

          <section aria-labelledby="odds-price" className="rounded-[12px] border border-hair bg-panel-2 p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h3 id="odds-price" className="flex items-center gap-1 text-[17px] font-semibold leading-tight tracking-[-0.015em] text-chalk">
                Call Price
                <InfoTip term="call price">
                  {pot !== null && bet !== null && price !== null
                    ? `Calling ${chips(bet)} to play for a pot of ${chips(pot + 2 * bet)} costs ${formatPercent(price)} of it, so the call pays off over time when your win odds are higher than ${formatPercent(price)}.`
                    : 'The share of the final pot that your call costs; a call pays off over time when your win odds are higher.'}
                </InfoTip>
              </h3>
              {price !== null && result !== null && (
                <Chip tone={result.equity > price ? 'gain' : 'loss'}>
                  {result.equity > price ? 'Good Call' : 'Too Expensive'}
                </Chip>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="label block">Pot before bet</span>
                <input
                  inputMode="decimal"
                  value={potText}
                  onChange={(event) => {
                    setPotText(event.target.value);
                  }}
                  className="tabular mt-2 block h-[40px] w-full rounded-[9px] border border-hair-2 bg-panel px-3 text-[15px] font-semibold text-chalk outline-none transition-colors focus:border-emerald"
                />
              </label>
              <label className="block">
                <span className="label block">Opponent bet</span>
                <input
                  inputMode="decimal"
                  value={betText}
                  onChange={(event) => {
                    setBetText(event.target.value);
                  }}
                  className="tabular mt-2 block h-[40px] w-full rounded-[9px] border border-hair-2 bg-panel px-3 text-[15px] font-semibold text-chalk outline-none transition-colors focus:border-emerald"
                />
              </label>
            </div>
            <p aria-live="polite" className="tabular mt-4 text-[14px] text-chalk-soft">
              {price === null && 'Enter a pot and a bet greater than zero.'}
              {price !== null && result === null && `Minimum win odds needed: ${formatPercent(price)}.`}
              {price !== null &&
                result !== null &&
                `Call price: ${formatPercent(price)} · Your win odds: ${formatPercent(result.equity)}.`}
            </p>
          </section>
        </aside>
      </div>
    </Sheet>
  );
}
