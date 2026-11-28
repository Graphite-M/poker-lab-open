import { createRng, type Rng } from '../core/cards';
import { decide, type Bot, type BotId } from './bots';
import { Hand } from './engine';

export interface ArenaSeat {
  name: string;
  bot: Bot;
}

export interface ArenaOptions {
  hands: number;
  seed: number;
  /** Stack every seat starts each hand with, in big blinds. Defaults to 100. */
  stackBigBlinds?: number;
}

export interface ArenaStanding {
  name: string;
  bot: BotId;
  hands: number;
  /** Average result in big blinds per 100 hands. */
  bbPer100: number;
  /** Half-width of the 95% confidence interval, in big blinds per 100 hands. */
  margin95: number;
  /** Share of hands in which the seat chose to put chips in before the flop. */
  vpip: number;
  /** Share of hands in which the seat raised before the flop. */
  pfr: number;
}

const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const DEFAULT_STACK_BIG_BLINDS = 100;
const MAX_ACTIONS_PER_HAND = 400;
const Z_95 = 1.96;

/** Lets the bots play a hand to the end. */
export function playOut(hand: Hand, bots: readonly Bot[], rng: Rng): void {
  let actions = 0;
  while (!hand.finished) {
    const view = hand.view();
    const bot = bots[view.seat];
    if (bot === undefined) throw new Error('Every seat needs a bot');
    hand.act(decide(bot, view, rng));
    actions += 1;
    if (actions > MAX_ACTIONS_PER_HAND) throw new Error('The hand did not end');
  }
}

/**
 * Plays many hands between bots and measures each one's result.
 * Stacks are reset every hand so the results are not distorted by who happens to be deep.
 */
export function runArena(seats: readonly ArenaSeat[], options: ArenaOptions): ArenaStanding[] {
  if (seats.length < 2) throw new Error('An arena needs at least two seats');
  if (!Number.isInteger(options.hands) || options.hands < 2) throw new Error('An arena needs at least two hands');

  const rng = createRng(options.seed);
  const stack = (options.stackBigBlinds ?? DEFAULT_STACK_BIG_BLINDS) * BIG_BLIND;
  const bots = seats.map((seat) => seat.bot);
  const sum = seats.map(() => 0);
  const sumOfSquares = seats.map(() => 0);
  const entered = seats.map(() => 0);
  const raised = seats.map(() => 0);

  for (let round = 0; round < options.hands; round += 1) {
    const hand = new Hand({
      seats: seats.map((seat) => ({ name: seat.name, stack })),
      button: round % seats.length,
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
      rng,
    });
    playOut(hand, bots, rng);

    const enteredNow = new Set<number>();
    const raisedNow = new Set<number>();
    for (const action of hand.log) {
      if (action.street !== 'preflop' || action.type === 'post') continue;
      if (action.type === 'call' || action.type === 'raise' || action.type === 'bet') enteredNow.add(action.seat);
      if (action.type === 'raise' || action.type === 'bet') raisedNow.add(action.seat);
    }
    for (let index = 0; index < seats.length; index += 1) {
      const result = hand.net(index) / BIG_BLIND;
      sum[index] = (sum[index] as number) + result;
      sumOfSquares[index] = (sumOfSquares[index] as number) + result * result;
      if (enteredNow.has(index)) entered[index] = (entered[index] as number) + 1;
      if (raisedNow.has(index)) raised[index] = (raised[index] as number) + 1;
    }
  }

  const hands = options.hands;
  return seats.map((seat, index) => {
    const mean = (sum[index] as number) / hands;
    const variance = Math.max(0, ((sumOfSquares[index] as number) - hands * mean * mean) / (hands - 1));
    return {
      name: seat.name,
      bot: seat.bot.id,
      hands,
      bbPer100: mean * 100,
      margin95: Z_95 * Math.sqrt(variance / hands) * 100,
      vpip: (entered[index] as number) / hands,
      pfr: (raised[index] as number) / hands,
    };
  });
}
