import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import type { Hand } from './engine';
import { call, check, fold, play, raiseTo, stackedDeck, table } from './testSupport';

const stacksOf = (hand: Hand): number[] => hand.seats.map((seat) => seat.stack);

describe('starting a hand', () => {
  it('posts the blinds to the left of the button and starts after the big blind', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000]);
    expect(hand.seats[1]?.streetBet).toBe(5);
    expect(hand.seats[2]?.streetBet).toBe(10);
    expect(hand.toAct).toBe(3);
    expect(hand.potTotal()).toBe(15);
  });

  it('names each seat by its position', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000]);
    expect(hand.seats.map((seat) => seat.position)).toEqual(['late', 'sb', 'bb', 'early', 'middle', 'late']);
  });

  it('lets the button post the small blind and act first heads-up', () => {
    const hand = table([1000, 1000]);
    expect(hand.seats[0]?.streetBet).toBe(5);
    expect(hand.seats[1]?.streetBet).toBe(10);
    expect(hand.toAct).toBe(0);
  });

  it('deals two distinct cards to every seat', () => {
    const hand = table([1000, 1000, 1000]);
    const cards = hand.seats.flatMap((seat) => seat.hole);
    expect(new Set(cards).size).toBe(6);
  });

  it('refuses a table with one player', () => {
    expect(() => table([1000])).toThrow();
  });
});

describe('betting', () => {
  it('gives the pot to the big blind when everyone folds', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000]);
    play(hand, [fold, fold, fold, fold, fold]);
    expect(hand.finished).toBe(true);
    expect(hand.wentToShowdown).toBe(false);
    expect(stacksOf(hand)).toEqual([1000, 995, 1005, 1000, 1000, 1000]);
  });

  it('requires a raise to be at least as big as the previous one', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000]);
    hand.act(raiseTo(30));
    expect(hand.legal().minRaiseTo).toBe(50);
    expect(() => hand.act(raiseTo(40))).toThrow(/smallest raise/i);
  });

  it('refuses a check against a bet and a call with nothing to call', () => {
    const hand = table([1000, 1000, 1000]);
    expect(() => hand.act(check)).toThrow(/check/i);
    play(hand, [call, call]);
    expect(() => hand.act(call)).toThrow(/call/i);
  });

  it('gives the big blind the option to raise after everyone only called', () => {
    const hand = table([1000, 1000, 1000]);
    play(hand, [call, call]);
    expect(hand.toAct).toBe(2);
    expect(hand.street).toBe('preflop');
    expect(hand.legal()).toMatchObject({ canCheck: true, canRaise: true, minRaiseTo: 20 });
    hand.act(check);
    expect(hand.street).toBe('flop');
  });

  it('deals the flop and starts with the first seat left of the button', () => {
    const hand = table([1000, 1000, 1000, 1000]);
    play(hand, [call, call, call, check]);
    expect(hand.board).toHaveLength(3);
    expect(hand.toAct).toBe(1);
    expect(hand.currentBet).toBe(0);
  });

  it('lets the big blind act first after the flop heads-up', () => {
    const hand = table([1000, 1000]);
    play(hand, [call, check]);
    expect(hand.street).toBe('flop');
    expect(hand.toAct).toBe(1);
  });

  it('returns a bet nobody called', () => {
    const hand = table([1000, 1000]);
    play(hand, [call, check, raiseTo(100), fold]);
    expect(hand.finished).toBe(true);
    expect(stacksOf(hand)).toEqual([990, 1010]);
  });

  it('does not reopen raising after an all-in smaller than a full raise', () => {
    const hand = table([1000, 1000, 160]);
    play(hand, [call, call, check]);
    hand.act(raiseTo(100));
    hand.act(raiseTo(150));
    expect(hand.seats[2]?.allIn).toBe(true);
    expect(hand.legal()).toMatchObject({ canRaise: true, minRaiseTo: 250 });
    hand.act(call);
    expect(hand.toAct).toBe(1);
    expect(hand.legal()).toMatchObject({ canRaise: false, callAmount: 50 });
  });

  it('stops asking for actions once the hand is over', () => {
    const hand = table([1000, 1000]);
    hand.act(fold);
    expect(() => hand.act(check)).toThrow(/over/i);
    expect(() => hand.legal()).toThrow(/over/i);
  });
});

describe('showdown', () => {
  it('awards the pot to the best hand', () => {
    const deck = stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s');
    const hand = table([1000, 1000], { deck });
    play(hand, [raiseTo(30), call, check, check, check, check, check, check]);
    expect(hand.wentToShowdown).toBe(true);
    expect(stacksOf(hand)).toEqual([1030, 970]);
    expect(hand.net(0)).toBe(30);
  });

  it('runs the board out when everyone is all-in', () => {
    const deck = stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s');
    const hand = table([1000, 1000], { deck });
    play(hand, [raiseTo(1000), call]);
    expect(hand.finished).toBe(true);
    expect(hand.board).toHaveLength(5);
    expect(stacksOf(hand)).toEqual([2000, 0]);
  });

  it('pays a short all-in only from the pot it could match', () => {
    const deck = stackedDeck(['As Ad', 'Kh Kc', 'Qh Qc'], '2c 7d 9h Js 3s');
    const hand = table([50, 1000, 1000], { deck });
    play(hand, [raiseTo(50), raiseTo(150), call]);
    play(hand, [raiseTo(200), call, check, check, check, check]);
    expect(hand.wentToShowdown).toBe(true);
    expect(stacksOf(hand)).toEqual([150, 1250, 650]);
    expect(hand.pots.map((pot) => pot.amount)).toEqual([150, 600]);
  });

  it('skips betting when only one player has chips left', () => {
    const deck = stackedDeck(['Kh Kc', 'As Ad'], '2c 7d 9h Js 3s');
    const hand = table([1000, 8], { deck });
    hand.act(call);
    expect(hand.finished).toBe(true);
    expect(stacksOf(hand)).toEqual([992, 16]);
  });

  it('asks nobody to act when a blind is all-in and the other player owes nothing', () => {
    const deck = stackedDeck(['Kh Kc', 'As Ad'], '2c 7d 9h Js 3s');
    const hand = table([3, 1000], { deck });
    expect(hand.finished).toBe(true);
    expect(hand.board).toHaveLength(5);
    expect(stacksOf(hand)).toEqual([0, 1003]);
  });

  it('splits the pot between equal hands and gives the odd chip to the first seat after the button', () => {
    const deck = stackedDeck(['2c 3d', '8c 9d', '4c 5d'], 'Ah Kh Qh Jh Th');
    const hand = table([1000, 1000, 1000], { deck });
    play(hand, [call, fold, check, check, check, check, check, check, check]);
    expect(hand.wentToShowdown).toBe(true);
    expect(stacksOf(hand)).toEqual([1002, 995, 1003]);
  });
});

describe('decision view', () => {
  it('describes the situation before the flop', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000]);
    expect(hand.view().situation).toBe('unopened');
    hand.act(call);
    expect(hand.view()).toMatchObject({ situation: 'limped', callers: 1 });
    hand.act(raiseTo(40));
    expect(hand.view()).toMatchObject({ situation: 'facingRaise', toCall: 40, pot: 65, currentBet: 40, streetBet: 0 });
    hand.act(raiseTo(120));
    expect(hand.view().situation).toBe('facingReraise');
  });

  it('counts the streets on which a seat has bet and flags a raise against it', () => {
    const hand = table([1000, 1000]);
    play(hand, [call, check]);
    hand.act(raiseTo(20));
    hand.act(raiseTo(80));
    expect(hand.view()).toMatchObject({ seat: 1, streetsBet: 1, facingRaise: true, toCall: 60 });
  });

  it('knows when a call would end the betting', () => {
    const hand = table([1000, 1000]);
    play(hand, [call, check]);
    hand.act(raiseTo(990));
    expect(hand.view().callEndsBetting).toBe(true);
  });
});

describe('chip conservation', () => {
  it('never creates or destroys chips across random hands', () => {
    const rng = createRng(99);
    for (let round = 0; round < 1500; round += 1) {
      const players = 2 + Math.floor(rng() * 5);
      const stacks = Array.from(Array(players).keys()).map(() => 1 + Math.floor(rng() * rng() * 2000));
      const hand = table(stacks, { rng, button: Math.floor(rng() * players) });
      let guard = 0;
      while (!hand.finished) {
        const legal = hand.legal();
        const roll = rng();
        if (legal.canRaise && roll < 0.3) {
          const span = legal.maxRaiseTo - legal.minRaiseTo;
          hand.act(raiseTo(legal.minRaiseTo + Math.floor(rng() * rng() * (span + 1))));
        } else if (legal.canCheck) {
          hand.act(check);
        } else {
          hand.act(roll < 0.5 ? fold : call);
        }
        guard += 1;
        if (guard > 500) throw new Error('The hand did not end');
      }
      const total = stacksOf(hand).reduce((sum, stack) => sum + stack, 0);
      expect(total).toBe(stacks.reduce((sum, stack) => sum + stack, 0));
      expect(stacksOf(hand).every((stack) => stack >= 0)).toBe(true);
      if (hand.wentToShowdown) expect(hand.board).toHaveLength(5);
    }
  });
});

describe('a blind that is all-in for less', () => {
  it('gives no decision to a small blind that already covers the big blind', () => {
    const deck = stackedDeck(['Kh Kc', 'As Ad'], '2c 7d 9h Js 3s');
    const hand = table([1000, 3], { deck });
    expect(hand.finished).toBe(true);
    expect(stacksOf(hand)).toEqual([997, 6]);
  });

  it('asks the small blind only for what the big blind could match', () => {
    const deck = stackedDeck(['Kh Kc', 'As Ad'], '2c 7d 9h Js 3s');
    const hand = table([1000, 7], { deck });
    expect(hand.legal().callAmount).toBe(2);
    expect(hand.view()).toMatchObject({ toCall: 2, pot: 12 });
    hand.act(call);
    expect(stacksOf(hand)).toEqual([993, 14]);
  });

  it('ends the hand when the only other player folds', () => {
    const deck = stackedDeck(['2c 3d', 'Kh Kc', 'As Ad'], '4c 7d 9h Js 5s');
    const hand = table([1000, 1000, 3], { deck });
    hand.act(fold);
    expect(hand.finished).toBe(true);
    expect(stacksOf(hand)).toEqual([1000, 997, 6]);
  });

  it('still charges the full big blind while someone else can act', () => {
    const hand = table([1000, 1000, 3, 1000]);
    expect(hand.toAct).toBe(3);
    expect(hand.view().toCall).toBe(10);
  });
});

describe('several short all-ins', () => {
  it('reopen raising once together they amount to a full raise', () => {
    const hand = table([1000, 1000, 160, 210]);
    play(hand, [call, call, call, check]);
    play(hand, [raiseTo(100), raiseTo(150), raiseTo(200)]);
    expect(hand.legal()).toMatchObject({ canRaise: true, minRaiseTo: 300 });
    hand.act(call);
    expect(hand.toAct).toBe(1);
    expect(hand.legal()).toMatchObject({ canRaise: true, callAmount: 100, minRaiseTo: 300 });
  });
});
