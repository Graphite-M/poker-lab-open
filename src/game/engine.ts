import { fullDeck, shuffle, type Card, type Rng } from '../core/cards';
import { evaluate } from '../core/evaluate';
import { positionGroup, type PositionGroup } from '../core/positions';
import type { PreflopSituation } from '../core/schema';

export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise';

export interface PlayerAction {
  type: ActionType;
  /** For a bet or raise: the seat's total commitment on this street afterwards. */
  to?: number;
}

export interface SeatConfig {
  name: string;
  stack: number;
}

export interface HandConfig {
  seats: readonly SeatConfig[];
  /** Index of the seat holding the dealer button. */
  button: number;
  smallBlind: number;
  bigBlind: number;
  rng: Rng;
  /** A fixed card order, used by tests. Hole cards are dealt seat by seat, then the board. */
  deck?: readonly Card[];
}

export interface SeatState {
  name: string;
  position: PositionGroup;
  startStack: number;
  stack: number;
  hole: [Card, Card];
  folded: boolean;
  allIn: boolean;
  /** Chips put in on the current street. */
  streetBet: number;
  /** Chips put in during the whole hand. */
  totalBet: number;
}

export interface LoggedAction {
  street: Street;
  seat: number;
  type: ActionType | 'post';
  /** Chips this action added to the pot. */
  amount: number;
  /** The seat's street commitment after the action. */
  to: number;
}

export interface LegalActions {
  canCheck: boolean;
  /** Chips needed to call, capped by the stack. Zero when checking is possible. */
  callAmount: number;
  canRaise: boolean;
  minRaiseTo: number;
  maxRaiseTo: number;
}

export interface Pot {
  amount: number;
  winners: number[];
}

/** Everything a player may know when it is their turn. */
export interface DecisionView {
  seat: number;
  hole: [Card, Card];
  board: readonly Card[];
  street: Street;
  position: PositionGroup;
  /** All chips in the middle, including bets on this street. */
  pot: number;
  toCall: number;
  /** The highest commitment on this street. */
  currentBet: number;
  /** What this seat has already put in on this street. */
  streetBet: number;
  stack: number;
  bigBlind: number;
  legal: LegalActions;
  /** Other players who have not folded. */
  opponents: number;
  situation: PreflopSituation;
  /** Players who only called before the first raise. */
  callers: number;
  /** Streets after the flop on which this seat already bet or raised. */
  streetsBet: number;
  /** This seat bet or raised on this street and now faces a bigger bet. */
  facingRaise: boolean;
  /** After a call nobody could bet any more. */
  callEndsBetting: boolean;
}

const NEXT_STREET: Record<Exclude<Street, 'river'>, { street: Street; cards: number }> = {
  preflop: { street: 'flop', cards: 3 },
  flop: { street: 'turn', cards: 1 },
  turn: { street: 'river', cards: 1 },
};

/** One hand of no-limit hold'em, from the blinds to the payout. */
export class Hand {
  readonly seats: SeatState[];
  readonly board: Card[] = [];
  readonly log: LoggedAction[] = [];
  readonly pots: Pot[] = [];
  readonly button: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  street: Street = 'preflop';
  toAct: number | null = null;
  currentBet = 0;
  finished = false;
  wentToShowdown = false;

  private readonly deck: readonly Card[];
  private deckIndex: number;
  private lastRaiseSize: number;
  private preflopRaises = 0;
  private preflopCallers = 0;
  private readonly needsAction: boolean[];
  /** The bet each seat faced when it last acted on this street; null until it acts. */
  private readonly matchedBet: (number | null)[];
  private readonly aggressedThisStreet: boolean[];
  private readonly streetsBet: number[];
  private readonly payouts: number[];

  constructor(config: HandConfig) {
    const players = config.seats.length;
    if (players < 2) throw new Error('A hand needs at least two players');
    if (!Number.isInteger(config.button) || config.button < 0 || config.button >= players) {
      throw new Error('The button is outside the table');
    }
    if (config.smallBlind <= 0 || config.bigBlind < config.smallBlind) throw new Error('The blinds are not valid');
    if (config.seats.some((seat) => !Number.isInteger(seat.stack) || seat.stack <= 0)) {
      throw new Error('Every player needs a positive whole stack');
    }

    this.deck = config.deck ?? shuffle(fullDeck(), config.rng);
    const cardsNeeded = players * 2 + 5;
    if (new Set(this.deck.slice(0, cardsNeeded)).size !== cardsNeeded) {
      throw new Error('The deck is too short or repeats a card');
    }

    this.button = config.button;
    this.smallBlind = config.smallBlind;
    this.bigBlind = config.bigBlind;
    this.lastRaiseSize = config.bigBlind;
    this.seats = config.seats.map((seat, index) => ({
      name: seat.name,
      position: positionGroup((index - config.button + players) % players, players),
      startStack: seat.stack,
      stack: seat.stack,
      hole: [this.deck[index * 2] as Card, this.deck[index * 2 + 1] as Card],
      folded: false,
      allIn: false,
      streetBet: 0,
      totalBet: 0,
    }));
    this.deckIndex = players * 2;
    this.needsAction = this.seats.map(() => false);
    this.matchedBet = this.seats.map(() => null);
    this.aggressedThisStreet = this.seats.map(() => false);
    this.streetsBet = this.seats.map(() => 0);
    this.payouts = this.seats.map(() => 0);

    const smallBlindSeat = players === 2 ? config.button : (config.button + 1) % players;
    const bigBlindSeat = (smallBlindSeat + 1) % players;
    this.post(smallBlindSeat, config.smallBlind);
    this.post(bigBlindSeat, config.bigBlind);
    this.currentBet = config.bigBlind;
    this.openBettingFor(this.actingSeats());
    this.advanceFrom((bigBlindSeat + 1) % players);
  }

  potTotal(): number {
    return this.seats.reduce((sum, seat) => sum + seat.totalBet, 0);
  }

  /** Chips won or lost by the seat. Final once the hand is finished. */
  net(seat: number): number {
    return (this.payouts[seat] as number) - this.seat(seat).totalBet;
  }

  legal(): LegalActions {
    const seat = this.requireTurn();
    const state = this.seat(seat);
    const owed = Math.max(0, this.betToMatch(seat) - state.streetBet);
    const maxRaiseTo = state.streetBet + state.stack;
    const smallestFullRaise = this.currentBet === 0 ? this.bigBlind : this.currentBet + this.lastRaiseSize;
    const someoneCanRespond = this.seats.some((other, index) => index !== seat && !other.folded && !other.allIn);
    // A seat that already acted may raise again only when it now faces at least one full raise,
    // whether that came as a single raise or as several all-ins that add up to one.
    const matched = this.matchedBet[seat] as number | null;
    const raisingOpen = matched === null || this.currentBet - matched >= this.lastRaiseSize;
    return {
      canCheck: owed === 0,
      callAmount: Math.min(owed, state.stack),
      canRaise: raisingOpen && maxRaiseTo > this.currentBet && someoneCanRespond,
      minRaiseTo: Math.min(smallestFullRaise, maxRaiseTo),
      maxRaiseTo,
    };
  }

  view(): DecisionView {
    const seat = this.requireTurn();
    const state = this.seat(seat);
    const legal = this.legal();
    const othersWithChips = this.seats.filter((other, index) => index !== seat && !other.folded && !other.allIn).length;
    const keepsChips = state.stack > legal.callAmount ? 1 : 0;
    return {
      seat,
      hole: state.hole,
      board: this.board,
      street: this.street,
      position: state.position,
      pot: this.potTotal(),
      toCall: legal.callAmount,
      currentBet: this.currentBet,
      streetBet: state.streetBet,
      stack: state.stack,
      bigBlind: this.bigBlind,
      legal,
      opponents: this.seats.filter((other, index) => index !== seat && !other.folded).length,
      situation: this.preflopSituation(),
      callers: this.preflopCallers,
      streetsBet: this.streetsBet[seat] as number,
      facingRaise: (this.aggressedThisStreet[seat] as boolean) && legal.callAmount > 0,
      callEndsBetting: othersWithChips + keepsChips <= 1,
    };
  }

  act(action: PlayerAction): void {
    const seat = this.requireTurn();
    const state = this.seat(seat);
    const legal = this.legal();

    switch (action.type) {
      case 'fold':
        state.folded = true;
        this.record(seat, 'fold', 0);
        break;
      case 'check':
        if (!legal.canCheck) throw new Error('Cannot check when facing a bet');
        this.record(seat, 'check', 0);
        break;
      case 'call':
        if (legal.callAmount <= 0) throw new Error('There is nothing to call');
        if (this.street === 'preflop' && this.preflopRaises === 0) this.preflopCallers += 1;
        this.record(seat, 'call', this.commit(seat, legal.callAmount));
        break;
      case 'bet':
      case 'raise':
        this.raise(seat, action.to, legal);
        break;
    }

    this.needsAction[seat] = false;
    this.matchedBet[seat] = this.currentBet;
    this.advanceFrom((seat + 1) % this.seats.length);
  }

  private raise(seat: number, to: number | undefined, legal: LegalActions): void {
    if (to === undefined || !Number.isInteger(to)) throw new Error('A bet needs a whole amount');
    if (!legal.canRaise) throw new Error('Raising is not allowed here');
    if (to > legal.maxRaiseTo) throw new Error(`The stack only covers ${String(legal.maxRaiseTo)}`);
    if (to < legal.minRaiseTo) throw new Error(`The smallest raise is to ${String(legal.minRaiseTo)}`);

    const state = this.seat(seat);
    const opening = this.currentBet === 0;
    const raiseSize = to - this.currentBet;
    const fullRaise = raiseSize >= this.lastRaiseSize;
    const paid = this.commit(seat, to - state.streetBet);
    this.currentBet = to;
    if (fullRaise) this.lastRaiseSize = raiseSize;

    this.seats.forEach((other, index) => {
      if (index !== seat && !other.folded && !other.allIn) this.needsAction[index] = true;
    });

    if (this.street === 'preflop') {
      this.preflopRaises += 1;
    } else if (!(this.aggressedThisStreet[seat] as boolean)) {
      this.streetsBet[seat] = (this.streetsBet[seat] as number) + 1;
    }
    this.aggressedThisStreet[seat] = true;
    this.record(seat, opening ? 'bet' : 'raise', paid);
  }

  private preflopSituation(): PreflopSituation {
    if (this.preflopRaises >= 2) return 'facingReraise';
    if (this.preflopRaises === 1) return 'facingRaise';
    return this.preflopCallers > 0 ? 'limped' : 'unopened';
  }

  private seat(index: number): SeatState {
    const state = this.seats[index];
    if (state === undefined) throw new Error('The seat is outside the table');
    return state;
  }

  private requireTurn(): number {
    if (this.finished || this.toAct === null) throw new Error('The hand is over');
    return this.toAct;
  }

  private post(seat: number, blind: number): void {
    this.record(seat, 'post', this.commit(seat, blind));
  }

  /** Moves chips from the stack into the pot, never more than the stack holds. */
  private commit(seat: number, amount: number): number {
    const state = this.seat(seat);
    const paid = Math.min(amount, state.stack);
    state.stack -= paid;
    state.streetBet += paid;
    state.totalBet += paid;
    if (state.stack === 0) state.allIn = true;
    return paid;
  }

  private record(seat: number, type: LoggedAction['type'], amount: number): void {
    this.log.push({ street: this.street, seat, type, amount, to: this.seat(seat).streetBet });
  }

  /** Seats that can still make decisions: not folded and with chips behind. */
  private actingSeats(): number[] {
    const acting: number[] = [];
    this.seats.forEach((seat, index) => {
      if (!seat.folded && !seat.allIn) acting.push(index);
    });
    return acting;
  }

  private openBettingFor(acting: readonly number[]): void {
    for (const seat of acting) {
      this.needsAction[seat] = true;
      this.matchedBet[seat] = null;
    }
  }

  /**
   * The bet a seat has to match. Normally the current bet, but when everyone else
   * still in the hand is all-in for less, there is nothing above their bets to call.
   */
  private betToMatch(seat: number): number {
    let highestCallable = 0;
    this.seats.forEach((other, index) => {
      if (index === seat || other.folded) return;
      highestCallable = Math.max(highestCallable, other.allIn ? other.streetBet : this.currentBet);
    });
    return Math.min(this.currentBet, highestCallable);
  }

  private nextRequired(start: number): number | null {
    const players = this.seats.length;
    const acting = this.actingSeats().length;
    for (let step = 0; step < players; step += 1) {
      const index = (start + step) % players;
      const state = this.seat(index);
      if (state.folded || state.allIn || !(this.needsAction[index] as boolean)) continue;
      // With nobody left to bet against, a seat that owes nothing has no decision to make.
      if (acting === 1 && this.betToMatch(index) <= state.streetBet) continue;
      return index;
    }
    return null;
  }

  private advanceFrom(start: number): void {
    if (this.seats.filter((seat) => !seat.folded).length === 1) {
      this.finish();
      return;
    }
    const next = this.nextRequired(start);
    if (next !== null) {
      this.toAct = next;
      return;
    }
    this.closeStreet();
  }

  private closeStreet(): void {
    while (this.street !== 'river') {
      this.dealNextStreet(this.street);
      const acting = this.actingSeats();
      if (acting.length >= 2) {
        this.openBettingFor(acting);
        this.toAct = this.nextRequired((this.button + 1) % this.seats.length);
        return;
      }
    }
    this.finish();
  }

  private dealNextStreet(from: Exclude<Street, 'river'>): void {
    const next = NEXT_STREET[from];
    for (let dealt = 0; dealt < next.cards; dealt += 1) {
      this.board.push(this.deck[this.deckIndex] as Card);
      this.deckIndex += 1;
    }
    this.street = next.street;
    this.currentBet = 0;
    this.lastRaiseSize = this.bigBlind;
    this.needsAction.fill(false);
    this.matchedBet.fill(null);
    this.aggressedThisStreet.fill(false);
    for (const seat of this.seats) seat.streetBet = 0;
  }

  /** Builds main and side pots from what each seat put in, then pays them out. */
  private finish(): void {
    this.toAct = null;
    this.finished = true;
    const live = this.seats.flatMap((seat, index) => (seat.folded ? [] : [index]));
    this.wentToShowdown = live.length > 1;
    const scores = this.seats.map((seat) =>
      this.wentToShowdown && !seat.folded ? evaluate([...seat.hole, ...this.board]) : -1,
    );

    const levels = [...new Set(this.seats.map((seat) => seat.totalBet).filter((bet) => bet > 0))].sort(
      (a, b) => a - b,
    );
    const players = this.seats.length;
    let previous = 0;
    for (const level of levels) {
      const floor = previous;
      const amount = this.seats.reduce(
        (sum, seat) => sum + Math.min(seat.totalBet, level) - Math.min(seat.totalBet, floor),
        0,
      );
      const eligible = live.filter((index) => this.seat(index).totalBet >= level);
      if (eligible.length === 0) {
        // Nobody still in the hand reached this level, so these chips go back to whoever put them in.
        this.seats.forEach((seat, index) => {
          const refund = Math.min(seat.totalBet, level) - Math.min(seat.totalBet, floor);
          this.payouts[index] = (this.payouts[index] as number) + refund;
        });
        previous = level;
        continue;
      }
      const best = Math.max(...eligible.map((index) => scores[index] as number));
      const winners = eligible.filter((index) => scores[index] === best);
      const share = Math.floor(amount / winners.length);
      let oddChips = amount - share * winners.length;
      // Odd chips go to the winners closest to the left of the button.
      const byPosition = [...winners].sort(
        (a, b) => ((a - this.button - 1 + players) % players) - ((b - this.button - 1 + players) % players),
      );
      for (const winner of byPosition) {
        const extra = oddChips > 0 ? 1 : 0;
        oddChips -= extra;
        this.payouts[winner] = (this.payouts[winner] as number) + share + extra;
      }
      this.pots.push({ amount, winners: byPosition });
      previous = level;
    }

    this.seats.forEach((seat, index) => {
      seat.stack += this.payouts[index] as number;
    });
  }
}
