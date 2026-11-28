import { createRng, formatCard, fullDeck, parseCards, shuffle, type Card } from '../core/cards';
import { Hand, type LoggedAction, type PlayerAction, type Street } from '../game/engine';

/**
 * The synthetic demo hand history: 24 made-up hands of one player ("Hero") at a six-seat play-chip
 * table, written in the neutral play-chip variant of the hand-history text format. They are played
 * through the table engine, so every hand is legal and its chips add up, and then written out the way
 * an exported history is.
 *
 * The hands carry the leaks beginners show most, so importing them gives the coach something to teach:
 * calling raises out of position with weak hands (and then paying again after the flop), not raising
 * strong hands, calling big river bets with a weak pair, chasing draws at a bad price. About a third of
 * the hands are played the way the plan plays them. No real player and no real hand is in them.
 *
 * `docs/synthetic-demo-hand-history.txt` is this text, written by `pnpm demo-history`; a test keeps the
 * two equal.
 */

/** Seats by their place from the button: the button, the blinds, then early, middle and the cutoff. */
type Role = 'btn' | 'sb' | 'bb' | 'utg' | 'mp' | 'co';

const ROLE_OFFSET: Record<Role, number> = { btn: 0, sb: 1, bb: 2, utg: 3, mp: 4, co: 5 };

interface DemoHand {
  /** The leak this hand shows, for readers of this file; not written into the history. */
  shows: string;
  hero: Role;
  /** Hole cards of the hero and of every player who acts; the others get cards from a fixed shuffle. */
  holes: Partial<Record<Role, string>>;
  board: string;
  /** Each player's actions in order; a player with none left checks when free, otherwise folds. */
  acts: Partial<Record<Role, PlayerAction[]>>;
}

const raise = (to: number): PlayerAction => ({ type: 'raise', to });
const bet = (to: number): PlayerAction => ({ type: 'bet', to });
const call: PlayerAction = { type: 'call' };
const check: PlayerAction = { type: 'check' };
const fold: PlayerAction = { type: 'fold' };

const HANDS: readonly DemoHand[] = [
  {
    shows: 'Big Blind calls a raise with king-seven, then calls a flop bet with nothing',
    hero: 'bb',
    holes: { bb: 'Kd 7c', co: 'Ah Jh' },
    board: 'Qs 8d 3h 2c 9s',
    acts: { co: [raise(30), bet(40), bet(100)], bb: [call, check, call, check, fold] },
  },
  {
    shows: 'Small Blind calls a raise with queen-five, then calls three bets with a pair of fives',
    hero: 'sb',
    holes: { sb: 'Qh 5h', btn: 'Kd Qs' },
    board: 'Kh 5d 4c 9s 2h',
    acts: { btn: [raise(25), bet(30), bet(70), bet(150)], sb: [call, check, call, check, call, check, call] },
  },
  {
    shows: 'Big Blind calls a raise with jack-four in a three-way pot, then calls bets on every round with a pair of fours',
    hero: 'bb',
    holes: { bb: 'Jc 4d', utg: 'Ad Qd', mp: '9h 9c' },
    board: 'Qh 8s 4s 2c 7d',
    acts: { utg: [raise(30), bet(60), bet(150), bet(400)], mp: [call, fold], bb: [call, check, call, check, call, check, call] },
  },
  {
    shows: 'Early seat just calls the blind with ace-queen, then checks top pair twice',
    hero: 'utg',
    holes: { utg: 'Ah Qc', mp: '6s 6d', btn: 'Qh Td' },
    board: 'Qs 7d 2c 9h 3s',
    acts: { utg: [call, check, call, check, bet(50)], mp: [call, check, fold], btn: [call, bet(25), check, call], sb: [call, check, fold], bb: [check, check, fold] },
  },
  {
    shows: 'Cutoff only calls a raise with a pair of kings, then checks and calls with three kings',
    hero: 'co',
    holes: { co: 'Kh Kd', utg: 'Ad Ac' },
    board: 'Ks 9d 4h 2c 7s',
    acts: { utg: [raise(30), check, bet(60), check, call], co: [call, check, call, bet(120)] },
  },
  {
    shows: 'Button raises ace-ten same suit and takes the blinds, as the plan does',
    hero: 'btn',
    holes: { btn: 'As Ts' },
    board: 'Kc 8h 4d 3s 2h',
    acts: { btn: [raise(25)] },
  },
  {
    shows: 'Middle seat folds seven-two, as the plan does',
    hero: 'mp',
    holes: { mp: '7c 2d', co: 'Ac Qd' },
    board: '9c 6h 5s Jd 3c',
    acts: { co: [raise(25)] },
  },
  {
    shows: 'Big Blind chases a flush draw on the flop and the turn at a price too high for it',
    hero: 'bb',
    holes: { bb: 'Ts 6s', sb: '9d 8c' },
    board: '9s 5s 2h Kd Qc',
    acts: { sb: [call, bet(20), bet(60), check], bb: [check, call, call, check] },
  },
  {
    shows: 'Early seat raises a pair of jacks, checks behind an ace and folds a weak pair to a big turn bet, as the plan does',
    hero: 'utg',
    holes: { utg: 'Jd Jc', bb: 'Ah 5h' },
    board: 'Ac 8d 3c 5s Kh',
    acts: { utg: [raise(30), check, fold], bb: [call, check, bet(40)] },
  },
  {
    shows: 'Small Blind calls the blind with jack-three, then calls a raise with top pair and a big river bet with a weak pair',
    hero: 'sb',
    holes: { sb: 'Jh 3s', bb: 'Kh 9h' },
    board: 'Jc 9d 2h 6c Kd',
    acts: { sb: [call, bet(15), bet(35), call, check, call], bb: [check, call, raise(120), bet(200)] },
  },
  {
    shows: 'Cutoff raises ace-nine of different suits, a hand outside the chart, and wins a small pot',
    hero: 'co',
    holes: { co: 'Ac 9d', bb: 'Kc 6c' },
    board: '9h 6d 2s Qc 3h',
    acts: { co: [raise(25), bet(35)], bb: [call, check, fold] },
  },
  {
    shows: 'Big Blind calls a raise with queen-four, calls a small flop bet as the plan does, then calls a turn bet and a river overbet with a pair of fours',
    hero: 'bb',
    holes: { bb: 'Qd 4c', btn: 'Ah Kc' },
    board: 'Ks Td 4h 3d 8c',
    acts: { btn: [raise(25), bet(15), bet(40), bet(250)], bb: [call, check, call, check, call, check, call] },
  },
  {
    shows: 'Middle seat raises king-queen same suit and takes the blinds, as the plan does',
    hero: 'mp',
    holes: { mp: 'Kc Qc' },
    board: 'Td 7s 4h 8c 2d',
    acts: { mp: [raise(30)] },
  },
  {
    shows: 'Button raises a pair of fives, checks a weak pair and folds it to a turn bet, as the plan does',
    hero: 'btn',
    holes: { btn: '5d 5c', bb: 'Kd Jd' },
    board: 'Kh 9c 4d 2s 7h',
    acts: { btn: [raise(25), check, fold], bb: [call, check, bet(30)] },
  },
  {
    shows: 'Early seat folds ace-five of different suits, as the plan does',
    hero: 'utg',
    holes: { utg: 'Ad 5s', mp: 'Kh Ks' },
    board: 'Qd 9h 6c 4s 2c',
    acts: { mp: [raise(30)] },
  },
  {
    shows: 'Big Blind raises ace-king after the small blind only calls, and bets the flop, as the plan does',
    hero: 'bb',
    holes: { bb: 'As Kd', sb: '8h 7h' },
    board: 'Kc 9s 5d 3h 2s',
    acts: { sb: [call, call, check, fold], bb: [raise(40), bet(55)] },
  },
  {
    shows: 'Small Blind calls a raise with king-eight, then calls turn and river bets with a weak pair',
    hero: 'sb',
    holes: { sb: 'Kc 8h', co: 'Ah Qd' },
    board: 'Ts 8d 2c Qh 3h',
    acts: { co: [raise(30), bet(20), bet(90), bet(220)], sb: [call, check, call, check, call, check, call] },
  },
  {
    shows: 'Cutoff folds ten-nine same suit, which is outside the chart there, as the plan does',
    hero: 'co',
    holes: { co: 'Th 9h', utg: 'Ac Kc' },
    board: '9d 8c 2s Jh 4d',
    acts: { utg: [raise(30)] },
  },
  {
    shows: 'Button raises queen-jack, bets top pair on two rounds and checks the river, as the plan does',
    hero: 'btn',
    holes: { btn: 'Qs Jd', bb: 'Ts 9s' },
    board: 'Qh 7c 3d 8s 2h',
    acts: { btn: [raise(25), bet(35), bet(80), check], bb: [call, check, call, check, call, check] },
  },
  {
    shows: 'Big Blind checks six-two for free and folds to a flop bet, as the plan does',
    hero: 'bb',
    holes: { bb: '6d 2c', sb: 'Kh Ts' },
    board: 'Kd Jh 9s 4c 3d',
    acts: { sb: [call, bet(10)], bb: [check, fold] },
  },
  {
    shows: 'Early seat calls a re-raise with a pair of tens, then calls a big flop bet with a weak pair',
    hero: 'utg',
    holes: { utg: 'Ts Tc', co: 'Ac Kd' },
    board: 'Ah Kc 5d 7s 2h',
    acts: { utg: [raise(30), call, check, call, check, fold], co: [raise(90), bet(100), bet(220)] },
  },
  {
    shows: 'Middle seat raises ace-jack same suit, bets top pair on two rounds, checks the river, as the plan does',
    hero: 'mp',
    holes: { mp: 'Ah Jh', btn: 'Js Ts' },
    board: 'Jc 7h 4h 2d Kd',
    acts: { mp: [raise(30), bet(45), bet(100), check], btn: [call, call, call, check] },
  },
  {
    shows: 'Big Blind calls a raise with nine-seven same suit, then calls a flop bet with nothing',
    hero: 'bb',
    holes: { bb: '9c 7c', mp: 'Qh Qd' },
    board: 'Qs 8h 2d Kc 4s',
    acts: { mp: [raise(30), bet(40), bet(100)], bb: [call, check, call, check, fold] },
  },
  {
    shows: 'Cutoff calls a re-raise with ace-king, as the plan does, then checks top pair twice',
    hero: 'co',
    holes: { co: 'Ad Kc', btn: 'Qd Qc' },
    board: 'Kh 6s 3d 9c 4h',
    acts: { co: [raise(30), call, check, call, check, bet(150)], btn: [raise(90), bet(120), check, call] },
  },
];

/** Hero sits in seat 1; the other names are made up for this demo. */
const NAMES: readonly string[] = ['Hero', 'RiverRita', 'LooseLou', 'TightTom', 'SteadyStella', 'QuickQuincy'];
const SEATS = NAMES.length;
const STACK = 1000;
const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const FIRST_HAND = 2611200001;
/** 20 Nov 2026, 19:00, one hand a minute. */
const FIRST_MINUTE = Date.UTC(2026, 10, 20, 19, 0, 0);
const MAX_ACTIONS = 200;

const pad = (value: number): string => String(value).padStart(2, '0');

function stamp(index: number): string {
  const date = new Date(FIRST_MINUTE + index * 60_000);
  return `${String(date.getUTCFullYear())}/${pad(date.getUTCMonth() + 1)}/${pad(date.getUTCDate())} ${String(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

/** The deck that deals the given hole cards by seat and the board, the rest from a fixed shuffle. */
function deckFor(spec: DemoHand, button: number, index: number): Card[] {
  const roleOf = (seat: number): Role => {
    const offset = (seat - button + SEATS) % SEATS;
    return (Object.keys(ROLE_OFFSET) as Role[]).find((role) => ROLE_OFFSET[role] === offset) ?? 'btn';
  };
  const fixed = new Set<Card>([...Object.values(spec.holes).flatMap((text) => parseCards(text)), ...parseCards(spec.board)]);
  const spare = shuffle(fullDeck().filter((card) => !fixed.has(card)), createRng(FIRST_HAND + index));
  const holes: Card[] = [];
  for (let seat = 0; seat < SEATS; seat += 1) {
    const given = spec.holes[roleOf(seat)];
    holes.push(...(given === undefined ? spare.splice(0, 2) : parseCards(given)));
  }
  const used = new Set([...holes, ...parseCards(spec.board)]);
  return [...holes, ...parseCards(spec.board), ...fullDeck().filter((card) => !used.has(card))];
}

/** Plays one scripted hand to the end. */
function playDemoHand(spec: DemoHand, index: number): { hand: Hand; button: number } {
  const button = (SEATS - ROLE_OFFSET[spec.hero]) % SEATS;
  const hand = new Hand({
    seats: NAMES.map((name) => ({ name, stack: STACK })),
    button,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    rng: createRng(index + 1),
    deck: deckFor(spec, button, index),
  });
  const queues = new Map<number, PlayerAction[]>();
  for (const [role, actions] of Object.entries(spec.acts) as [Role, PlayerAction[]][]) {
    queues.set((button + ROLE_OFFSET[role]) % SEATS, [...actions]);
  }
  for (let step = 0; !hand.finished; step += 1) {
    if (step > MAX_ACTIONS) throw new Error(`Demo hand ${String(index + 1)} does not end`);
    const seat = hand.toAct;
    if (seat === null) throw new Error(`Demo hand ${String(index + 1)} has nobody to act`);
    const next = queues.get(seat)?.shift() ?? (hand.legal().canCheck ? check : fold);
    hand.act(next);
  }
  for (const [seat, left] of queues) {
    if (left.length > 0) throw new Error(`Demo hand ${String(index + 1)}: ${NAMES[seat] ?? ''} has unused actions`);
  }
  return { hand, button };
}

const STREET_HEADER: Record<Exclude<Street, 'preflop'>, { name: string; cards: number }> = {
  flop: { name: 'FLOP', cards: 3 },
  turn: { name: 'TURN', cards: 4 },
  river: { name: 'RIVER', cards: 5 },
};

const cardsText = (cards: readonly Card[]): string => cards.map(formatCard).join(' ');

function streetLine(street: Exclude<Street, 'preflop'>, board: readonly Card[]): string {
  const { name, cards } = STREET_HEADER[street];
  if (street === 'flop') return `*** FLOP *** [${cardsText(board.slice(0, 3))}]`;
  return `*** ${name} *** [${cardsText(board.slice(0, cards - 1))}] [${cardsText(board.slice(cards - 1, cards))}]`;
}

/** The part of the last bet nobody matched, and who made it. */
function uncalled(log: readonly LoggedAction[]): { seat: number; amount: number } | null {
  const last = log.at(-1)?.street;
  const committed = Array<number>(SEATS).fill(0);
  for (const action of log) if (action.street === last) committed[action.seat] = Math.max(committed[action.seat] ?? 0, action.to);
  const highest = Math.max(...committed);
  const seat = committed.indexOf(highest);
  const next = Math.max(0, ...committed.map((amount, other) => (other === seat ? 0 : amount)));
  return highest > next ? { seat, amount: highest - next } : null;
}

/** One finished hand as hand-history text in the neutral play-chip format. */
function writeHand(hand: Hand, button: number, index: number): string {
  const name = (seat: number): string => NAMES[seat] ?? '';
  const lines = [
    `Synthetic Demo Hand #${String(FIRST_HAND + index)}:  Hold'em No Limit (${String(SMALL_BLIND)}/${String(BIG_BLIND)}) - ${stamp(index)}`,
    `Table 'Synthetic Demo' 6-max Seat #${String(button + 1)} is the button`,
    ...NAMES.map((player, seat) => `Seat ${String(seat + 1)}: ${player} (${String(STACK)} in chips)`),
  ];
  let posts = 0;
  let street: Street = 'preflop';
  let currentBet = 0;
  const putIn = Array<number>(SEATS).fill(0);
  for (const action of hand.log) {
    if (action.street !== street) {
      street = action.street;
      currentBet = 0;
      if (street !== 'preflop') lines.push(streetLine(street, hand.board));
    }
    putIn[action.seat] = (putIn[action.seat] ?? 0) + action.amount;
    const who = name(action.seat);
    switch (action.type) {
      case 'post':
        lines.push(`${who}: posts ${posts === 0 ? 'small' : 'big'} blind ${String(action.amount)}`);
        posts += 1;
        if (posts === 2) lines.push('*** HOLE CARDS ***', `Dealt to Hero [${cardsText(hand.seats[0]?.hole ?? [])}]`);
        break;
      case 'fold':
        lines.push(`${who}: folds`);
        break;
      case 'check':
        lines.push(`${who}: checks`);
        break;
      case 'call':
        lines.push(`${who}: calls ${String(action.amount)}`);
        break;
      case 'bet':
        lines.push(`${who}: bets ${String(action.amount)}`);
        break;
      case 'raise':
        lines.push(`${who}: raises ${String(action.to - currentBet)} to ${String(action.to)}`);
        break;
    }
    currentBet = Math.max(currentBet, action.to);
  }
  // Streets dealt after the betting ended (an all-in) still show their cards.
  const dealt: Exclude<Street, 'preflop'>[] = (['flop', 'turn', 'river'] as const).filter((next) => hand.board.length >= STREET_HEADER[next].cards);
  for (const next of dealt) {
    if (!hand.log.some((action) => action.street === next)) lines.push(streetLine(next, hand.board));
  }
  const back = uncalled(hand.log);
  if (back !== null) lines.push(`Uncalled bet (${String(back.amount)}) returned to ${name(back.seat)}`);
  if (hand.wentToShowdown) {
    lines.push('*** SHOW DOWN ***');
    hand.seats.forEach((seat, seatIndex) => {
      if (!seat.folded) lines.push(`${name(seatIndex)}: shows [${cardsText(seat.hole)}]`);
    });
  }
  let pot = 0;
  for (let seat = 0; seat < SEATS; seat += 1) {
    const collected = hand.net(seat) + (putIn[seat] ?? 0) - (back?.seat === seat ? back.amount : 0);
    pot += (putIn[seat] ?? 0) - (back?.seat === seat ? back.amount : 0);
    if (collected > 0) lines.push(`${name(seat)} collected ${String(collected)} from pot`);
  }
  lines.push('*** SUMMARY ***', `Total pot ${String(pot)} | Rake 0`);
  if (hand.board.length > 0) lines.push(`Board [${cardsText(hand.board)}]`);
  return lines.join('\n');
}

/** Whether a saved hand comes from the synthetic demo, so the screens can label it. */
export function isSyntheticDemo(handId: string): boolean {
  return handId.startsWith('demo-');
}

/** What each demo hand shows, in order, for tests and readers. */
export const DEMO_HAND_STORIES: readonly string[] = HANDS.map((spec) => spec.shows);

/** The whole synthetic demo history as text, hands separated by a blank line. */
export function syntheticDemoHistory(): string {
  return `${HANDS.map((spec, index) => {
    const { hand, button } = playDemoHand(spec, index);
    return writeHand(hand, button, index);
  }).join('\n\n')}\n`;
}
