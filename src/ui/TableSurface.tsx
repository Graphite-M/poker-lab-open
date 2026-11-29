import { useId, type CSSProperties, type ReactElement } from 'react';
import type { Card } from '../core/cards';
import type { ActionType } from '../game/engine';
import { ACTION_NOUN, formatBb, formatSignedBb } from '../text/en';
import { BetChips, ChipStack } from './ChipStack';
import { phoneDealerAnchor, type Point, type PuckAnchor } from './dealerPlacement';
import { BoardSlots, CardFan } from './PlayingCard';

export interface TableSeat {
  name: string;
  stack: number;
  /** Chips put in on the current street. */
  streetBet: number;
  folded: boolean;
  allIn: boolean;
  /** Cards to show face up. Null shows two face-down cards while the seat is still in the hand. */
  hole: readonly [Card, Card] | null;
  isButton: boolean;
  /** Marks the seat that is to act, or that has just acted. */
  highlighted: boolean;
  lastAction: ActionType | null;
  /** Chips won or lost, once the hand is over and the figure is known. */
  net: number | null;
  /** Marks a seat played by a Style Twin: built from a hand history, or from a synthetic demo pack. */
  twin?: 'history' | 'demo';
}

interface TableSurfaceProps {
  seats: readonly TableSeat[];
  /** The seat drawn at the bottom of the table, facing the viewer. */
  heroSeat: number;
  board: readonly Card[];
  pot: number;
  bigBlind: number;
  finished: boolean;
}

/** Seat ellipse geometry in percent of the table container, for wide desktop and tall phone layouts. */
interface Layout {
  centre: Point;
  radius: Point;
  /** Width over height of the table area, to keep offsets proportional. */
  aspect: number;
}

const WIDE: Layout = { centre: { x: 50, y: 53 }, radius: { x: 42, y: 37 }, aspect: 5 / 3 };
const TALL: Layout = { centre: { x: 50, y: 52 }, radius: { x: 37, y: 37 }, aspect: 4 / 5 };
/** Superellipse exponent pushes seats cleanly into the rounded stadium corners. */
const SQUARENESS = 2 / 3;
/** Fraction from a seat towards table center where its street bet pill sits. */
const BET_PULL = 0.34;
const BOARD_Y = 47;

const signedPower = (value: number): number => Math.sign(value) * Math.abs(value) ** SQUARENESS;

/** Seat nameplate centers: Hero at the bottom, opponents clockwise around the table. */
function seatSpot(seat: number, heroSeat: number, seats: number, layout: Layout): Point {
  const slot = (seat - heroSeat + seats) % seats;
  if (seats >= 7 && layout === TALL) {
    if (slot === 0) return { x: 50, y: 89 };
    // On phones keep the centre clear for all five board cards. Seats keep their clockwise order.
    const leftSeats = Math.ceil((seats - 1) / 2);
    const onLeft = slot <= leftSeats;
    const rows = onLeft ? leftSeats : seats - 1 - leftSeats;
    const row = onLeft ? leftSeats - slot : slot - leftSeats - 1;
    return { x: onLeft ? 13 : 87, y: 17 + (65 * row) / (rows - 1) };
  }
  const angle = (2 * Math.PI * slot) / seats;
  return {
    x: layout.centre.x - layout.radius.x * signedPower(Math.sin(angle)),
    y: layout.centre.y + layout.radius.y * signedPower(Math.cos(angle)),
  };
}

/** Positions the dealer puck cleanly beside its seat on the felt, clear of cards, nameplates, and bet pills. */
function buttonSpot(spot: Point, layout: Layout): Point {
  // Top-center seat: sit cleanly to the left of the nameplate / bet lane.
  if (Math.abs(spot.x - layout.centre.x) < 6 && spot.y < layout.centre.y) {
    return { x: spot.x - (layout.aspect > 1 ? 10.5 : 15), y: spot.y + 8.5 };
  }
  const dx = (layout.centre.x - spot.x) * layout.aspect;
  const dy = layout.centre.y - spot.y;
  const length = Math.hypot(dx, dy) || 1;
  const ux = dx / length;
  const uy = dy / length;
  const along = 14;
  const aside = 8;
  return { x: spot.x + (ux * along - uy * aside) / layout.aspect, y: spot.y + uy * along + ux * aside };
}

const pct = (value: number): string => `${value.toFixed(2)}%`;

/** Places an element at one coordinate on phones and another from the small breakpoint up. */
function placed(tall: Point, wide: Point): CSSProperties {
  return { '--x': pct(tall.x), '--y': pct(tall.y), '--xs': pct(wide.x), '--ys': pct(wide.y) } as CSSProperties;
}

/** Like placed, for a phone anchor that carries a pixel nudge. */
function placedNudged(tall: PuckAnchor, wide: Point): CSSProperties {
  return {
    '--x': `calc(${pct(tall.x)} + ${String(tall.dxPx)}px)`,
    '--y': `calc(${pct(tall.y)} + ${String(tall.dyPx)}px)`,
    '--xs': pct(wide.x),
    '--ys': pct(wide.y),
  } as CSSProperties;
}

const PLACED = 'absolute left-[var(--x)] top-[var(--y)] -translate-x-1/2 -translate-y-1/2 sm:left-[var(--xs)] sm:top-[var(--ys)]';

/* ─────────────────────────── table art ─────────────────────────── */

interface TableArtProps {
  width: number;
  height: number;
  className: string;
}

/** Minimal studio poker table: matte dark-slate rail, deep forest-slate felt, whisper-thin inner oval line. */
function TableArt({ width, height, className }: TableArtProps): ReactElement {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  const wide = width > height;
  const railX = wide ? 62 : 48;
  // The phone table is 5:6; its rail keeps the same share of the height as before (13.6 % to 88 %).
  const railTop = wide ? 94 : Math.round(height * 0.136);
  const railW = width - 2 * railX;
  const railH = wide ? 448 : Math.round(height * 0.744);
  const round = Math.min(railW, railH) / 2;
  const inset = (by: number): { x: number; y: number; width: number; height: number; rx: number } => ({
    x: railX + by,
    y: railTop + by,
    width: railW - 2 * by,
    height: railH - 2 * by,
    rx: Math.max(0, round - by),
  });
  const felt = inset(16);
  const ref = (name: string): string => `url(#${name}${id})`;

  return (
    <svg
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full overflow-visible ${className}`}
    >
      <defs>
        <filter id={`shadow${id}`} x="-15%" y="-15%" width="130%" height="130%">
          <feGaussianBlur stdDeviation="22" />
        </filter>
        <filter id={`inner${id}`} x="-8%" y="-8%" width="116%" height="116%">
          <feGaussianBlur stdDeviation="8" />
        </filter>
        <radialGradient id={`felt${id}`} cx="50%" cy="45%" r="68%">
          <stop offset="0%" stopColor="#1A3A31" />
          <stop offset="75%" stopColor="#112721" />
          <stop offset="100%" stopColor="#0D1F1A" />
        </radialGradient>
        <clipPath id={`feltClip${id}`}>
          <rect {...felt} />
        </clipPath>
      </defs>

      <rect
        x={railX + 8}
        y={railTop + 18}
        width={railW - 16}
        height={railH - 8}
        rx={round}
        fill="rgba(0,0,0,0.55)"
        filter={ref('shadow')}
      />

      {/* Minimal matte dark-slate bezel rail */}
      <rect {...inset(0)} fill="#1D2127" stroke="rgba(255,255,255,0.09)" strokeWidth="1" />

      {/* Deep matte forest-slate felt */}
      <rect {...felt} fill={ref('felt')} />
      <g clipPath={ref('feltClip')}>
        <rect {...felt} fill="none" stroke="rgba(0,0,0,0.38)" strokeWidth="12" filter={ref('inner')} />
      </g>
      <rect {...felt} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="1" />

      {/* Whisper-thin inner study oval */}
      <rect {...inset(44)} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="1" />
    </svg>
  );
}

/* ─────────────────────────── seats ─────────────────────────── */

interface SeatProps {
  seat: TableSeat;
  tall: Point;
  wide: Point;
  hero: boolean;
  bigBlind: number;
  finished: boolean;
}

function Seat({ seat, tall, wide, hero, bigBlind, finished }: SeatProps): ReactElement {
  const won = finished && seat.net !== null && seat.net > 0;
  const lost = finished && seat.net !== null && seat.net < 0;
  const openAgent = /^(R1[456]) Open (\d+)$/.exec(seat.name);

  let status = formatBb(seat.stack, bigBlind);
  if (seat.folded) status = ACTION_NOUN.fold;
  else if (finished && seat.net !== null && seat.net !== 0) status = formatSignedBb(seat.net / bigBlind);
  else if (seat.allIn) status = 'all-in';

  // Phones omit floating bet pills, so the nameplate shows the current street action instead.
  let compactStatus = status;
  if (!seat.folded && !finished && seat.streetBet > 0) compactStatus = `bet ${formatBb(seat.streetBet, bigBlind)}`;
  else if (!seat.folded && !finished && seat.lastAction === 'check') compactStatus = ACTION_NOUN.check;

  const statusTone = seat.folded
    ? 'text-chalk-mute'
    : won
      ? 'text-gain'
      : lost
        ? 'text-loss'
        : seat.allIn
          ? 'text-crimson'
          : 'text-chalk-soft';
  const podState = won ? 'seat-pod-winner' : seat.highlighted ? 'seat-pod-active' : '';
  const showCards = hero ? seat.hole !== null : !seat.folded;

  return (
    <div style={placed(tall, wide)} className={`${PLACED} ${hero ? 'z-20' : 'z-10'}`}>
      <div className="relative flex flex-col items-center">
        {showCards && (
          <div className={`pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 ${hero ? 'mb-2.5' : 'mb-2'}`}>
            {hero ? (
              <>
                <span className="block sm:hidden">
                  <CardFan cards={seat.hole ?? [null, null]} size="md" dimmed={seat.folded} />
                </span>
                <span className="hidden sm:block">
                  <CardFan cards={seat.hole ?? [null, null]} size="lg" dimmed={seat.folded} />
                </span>
              </>
            ) : (
              <CardFan cards={seat.hole ?? [null, null]} size="sm" deal={seat.hole !== null} />
            )}
          </div>
        )}
        <div
          className={`${podState} ${seat.folded ? 'seat-pod-folded' : ''} seat-pod flex h-[44px] w-[108px] flex-col items-center justify-center px-2 sm:h-[46px] sm:w-[132px] sm:px-2.5`}
        >
          {seat.twin !== undefined && (
            <span data-seat-twin={seat.twin} className="twin-pill absolute -bottom-[8px] left-1/2 -translate-x-1/2 whitespace-nowrap">
              {seat.twin === 'demo' ? 'Demo twin' : 'Style Twin'}
            </span>
          )}
          <p className="max-w-full text-[12.5px] font-semibold leading-tight text-chalk sm:text-[13px]">
            <span className="block truncate" title={seat.name} aria-label={seat.name}>
              {openAgent ? <>{openAgent[1]}<span className="seat-policy-edition"> Open</span> {openAgent[2]}</> : seat.name}
            </span>
          </p>
          <p className={`${statusTone} tabular mt-0.5 whitespace-nowrap text-[12px] font-semibold leading-tight`}>
            <span className="sm:hidden">{compactStatus}</span>
            <span className="hidden sm:inline">{status}</span>
          </p>
        </div>
      </div>
    </div>
  );
}

interface BetMarkerProps {
  seat: TableSeat;
  spot: Point;
  hero: boolean;
  bigBlind: number;
}

/** Street bet pill or check badge placed cleanly on the felt in front of its seat. Hidden on phones. */
function BetMarker({ seat, spot, hero, bigBlind }: BetMarkerProps): ReactElement | null {
  if (seat.folded) return null;
  if (seat.streetBet === 0 && seat.lastAction !== 'check') return null;
  const content =
    seat.streetBet > 0 ? (
      <BetChips bigBlinds={seat.streetBet / bigBlind} text={formatBb(seat.streetBet, bigBlind)} />
    ) : (
      <span className="amount-pill text-chalk-soft!">{ACTION_NOUN.check}</span>
    );
  // Hero's hole cards sit directly above Hero's nameplate, so Hero's bet sits cleanly to the left.
  if (hero) {
    return (
      <span className="animate-settle absolute right-[calc(50%+84px)] top-[83%] z-20 hidden -translate-y-1/2 sm:block">{content}</span>
    );
  }
  const x = spot.x + (WIDE.centre.x - spot.x) * BET_PULL;
  const y = spot.y + (BOARD_Y - spot.y) * BET_PULL;
  return (
    <span style={{ left: pct(x), top: pct(y) }} className="animate-settle absolute z-20 hidden -translate-x-1/2 -translate-y-1/2 sm:block">
      {content}
    </span>
  );
}

/** Modern poker study table: seats around a matte stadium rail, board and pot centered on the felt. */
export function TableSurface({ seats, heroSeat, board, pot, bigBlind, finished }: TableSurfaceProps): ReactElement {
  const wideSpots = Array.from(seats.keys(), (index) => seatSpot(index, heroSeat, seats.length, WIDE));
  const tallSpots = Array.from(seats.keys(), (index) => seatSpot(index, heroSeat, seats.length, TALL));
  const dealer = seats.findIndex((seat) => seat.isButton);
  const heroAt = (index: number): boolean => index === heroSeat;
  const hasBoard = board.length > 0;

  let dealerStyle: CSSProperties | null = null;
  if (dealer >= 0) {
    const wide = wideSpots[dealer] ?? WIDE.centre;
    const tall = tallSpots[dealer] ?? TALL.centre;
    dealerStyle = heroAt(dealer)
      ? placed({ x: 74, y: 86 }, { x: 50, y: 89 })
      : placedNudged(phoneDealerAnchor(tall, TALL.centre), buttonSpot(wide, WIDE));
  }

  return (
    <div className={`table-surface relative mx-auto mt-4 aspect-[5/6] w-full max-w-[460px] sm:mt-4 sm:aspect-[5/3] sm:min-w-[min(580px,100%)] sm:max-w-[min(980px,calc((100dvh-285px)*5/3))] ${seats.length >= 7 ? 'large-lineup' : ''}`}>
      <TableArt width={1000} height={600} className="hidden sm:block" />
      <TableArt width={600} height={720} className="sm:hidden" />

      <div
        className={`absolute left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/[0.08] bg-[#0F1114]/65 px-3.5 py-1.5 backdrop-blur-xs transition-[top,bottom] duration-200 ${
          hasBoard
            ? 'bottom-[calc(53%+40px)] sm:bottom-[calc(53%+44px)] lg:bottom-[calc(53%+48px)]'
            : 'top-[47%] -translate-y-1/2'
        }`}
      >
        {pot > 0 && <ChipStack bigBlinds={pot / bigBlind} />}
        <span className="label text-chalk-soft!">Pot</span>
        <span className="tabular text-[15px] font-semibold leading-none text-chalk sm:text-[16px]">
          {formatBb(pot, bigBlind)}
        </span>
      </div>

      {hasBoard && (
        <div className="absolute left-1/2 top-[47%] -translate-x-1/2 -translate-y-1/2">
          <BoardSlots cards={board} size="md" />
        </div>
      )}

      {dealerStyle !== null && (
        <span
          aria-label="Dealer"
          title="Dealer"
          role="img"
          style={dealerStyle}
          className={`${PLACED} dealer-button z-20 transition-[left,top] duration-300 ${heroAt(dealer) ? 'sm:left-[calc(50%+86px)]!' : ''}`}
        >
          D
        </span>
      )}

      {seats.map((seat, index) => (
        <BetMarker
          key={`bet-${String(index)}`}
          seat={seat}
          spot={wideSpots[index] ?? WIDE.centre}
          hero={heroAt(index)}
          bigBlind={bigBlind}
        />
      ))}
      {seats.map((seat, index) => (
        <Seat
          key={`seat-${String(index)}`}
          seat={seat}
          tall={tallSpots[index] ?? TALL.centre}
          wide={wideSpots[index] ?? WIDE.centre}
          hero={heroAt(index)}
          bigBlind={bigBlind}
          finished={finished}
        />
      ))}
    </div>
  );
}
