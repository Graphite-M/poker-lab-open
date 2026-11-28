import type { LoggedAction, Street } from '../game/engine';
import type { HandRecord } from '../game/record';

/**
 * The running totals of a hand while its action log is read back:
 * who has how many chips, what is in the middle, who has folded.
 * The decision replay and the step-by-step timeline both keep their books here.
 */
export class Ledger {
  street: Street = 'preflop';
  pot = 0;
  readonly stacks: number[];
  /** Chips each seat has put in on the current street. */
  readonly streetBets: number[];
  readonly folded: boolean[];

  constructor(record: HandRecord) {
    this.stacks = record.seats.map((seat) => seat.startStack);
    this.streetBets = record.seats.map(() => 0);
    this.folded = record.seats.map(() => false);
  }

  /** Moves to the given street when it is not the current one. Returns whether a new street began. */
  enter(street: Street): boolean {
    if (street === this.street) return false;
    this.street = street;
    this.streetBets.fill(0);
    return true;
  }

  /** Books the chips and the fold of one action. */
  apply(action: LoggedAction): void {
    this.pot += action.amount;
    this.stacks[action.seat] = (this.stacks[action.seat] as number) - action.amount;
    this.streetBets[action.seat] = action.to;
    if (action.type === 'fold') this.folded[action.seat] = true;
  }

  /** Chips this seat owes to call `currentBet`, capped by its stack and opponents' all-ins. */
  toCall(seat: number, currentBet: number): number {
    const stack = this.stacks[seat] ?? 0;
    const streetBet = this.streetBets[seat] ?? 0;
    let highestCallable = 0;
    for (let other = 0; other < this.stacks.length; other += 1) {
      if (other === seat || (this.folded[other] ?? false)) continue;
      const candidate = (this.stacks[other] ?? 0) > 0 ? currentBet : (this.streetBets[other] ?? 0);
      if (candidate > highestCallable) highestCallable = candidate;
    }
    return Math.min(Math.max(0, Math.min(currentBet, highestCallable) - streetBet), stack);
  }
}
