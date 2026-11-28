import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import { BOTS, decide, type Bot } from './bots';
import type { Hand, PlayerAction } from './engine';
import { call, check, play, raiseTo, stackedDeck, table } from './testSupport';

const SIX = [1000, 1000, 1000, 1000, 1000, 1000];
const FILLER = ['2c 3d', '4c 5d', '6c 8d'];

/** Six-handed table where the early seat (3) and the middle seat (4) hold the given cards. */
function sixHanded(early: string, middle: string): Hand {
  return table(SIX, { deck: stackedDeck([...FILLER, early, middle, '9c Td'], 'Ks 7h 2s Tc 4h') });
}

const schemaMove = (hand: Hand): PlayerAction => decide(BOTS.schema, hand.view(), createRng(5));

describe('schema bot before the flop', () => {
  it('folds a weak hand from an early seat', () => {
    expect(schemaMove(sixHanded('7c 2d', 'Ah Ad'))).toEqual({ type: 'fold' });
  });

  it('opens a strong hand to three big blinds', () => {
    expect(schemaMove(sixHanded('As Ad', 'Qh Qd'))).toEqual({ type: 'raise', to: 30 });
  });

  it('adds one big blind for every player who only called', () => {
    const hand = sixHanded('7c 2d', 'Kh Qh');
    hand.act(call);
    expect(schemaMove(hand)).toEqual({ type: 'raise', to: 40 });
  });

  it('reraises queens to three times the raise', () => {
    const hand = sixHanded('As Ad', 'Qh Qd');
    hand.act(raiseTo(30));
    expect(schemaMove(hand)).toEqual({ type: 'raise', to: 90 });
  });

  it('calls a raise with jacks and folds nines', () => {
    const jacks = sixHanded('As Ad', 'Jh Jd');
    jacks.act(raiseTo(30));
    expect(schemaMove(jacks)).toEqual({ type: 'call' });

    const nines = sixHanded('As Ad', '9h 9d');
    nines.act(raiseTo(30));
    expect(schemaMove(nines)).toEqual({ type: 'fold' });
  });

  it('checks the big blind for free with a weak hand', () => {
    const hand = table([1000, 1000, 1000], { deck: stackedDeck(['2c 3d', '4c 5d', '7c 2d'], 'Ks 9h 8s Jd 4h') });
    play(hand, [call, call]);
    expect(schemaMove(hand)).toEqual({ type: 'check' });
  });

  it('moves all-in with aces against a reraise', () => {
    const hand = sixHanded('As Ad', 'Qh Qd');
    play(hand, [raiseTo(30), raiseTo(90), { type: 'fold' }, { type: 'fold' }, { type: 'fold' }, { type: 'fold' }]);
    expect(schemaMove(hand)).toEqual({ type: 'raise', to: 1000 });
  });
});

describe('schema bot after the flop', () => {
  const headsUp = (button: string, bigBlind: string, board: string): Hand => {
    const hand = table([1000, 1000], { deck: stackedDeck([button, bigBlind], board) });
    play(hand, [call, check]);
    return hand;
  };

  it('bets two thirds of the pot with top pair', () => {
    const hand = headsUp('Ah Kd', '9c 8c', 'As 7h 2d 3s 4c');
    hand.act(check);
    expect(schemaMove(hand)).toEqual({ type: 'bet', to: 13 });
  });

  it('folds nothing to a bet', () => {
    const hand = headsUp('Ah Kd', '9c 8c', 'As 7h 2d 3s 4c');
    play(hand, [check, raiseTo(13)]);
    expect(schemaMove(hand)).toEqual({ type: 'fold' });
  });

  it('checks instead of folding when nobody has bet', () => {
    const hand = headsUp('Ah Kd', '9c 8c', 'As 7h 2d 3s 4c');
    expect(schemaMove(hand)).toEqual({ type: 'check' });
  });

  it('raises a bet with two pair', () => {
    const hand = headsUp('Ah 7d', '9c 8c', 'As 7h 2d 3s 4c');
    play(hand, [raiseTo(20)]);
    expect(schemaMove(hand)).toEqual({ type: 'raise', to: 60 });
  });
});

describe('style bots', () => {
  const styles: Bot[] = [BOTS.rock, BOTS.station, BOTS.maniac, BOTS.solid];

  it('only ever make legal moves', () => {
    const rng = createRng(77);
    for (let round = 0; round < 300; round += 1) {
      const hand = table(SIX, { rng, button: round % 6 });
      let guard = 0;
      while (!hand.finished) {
        const seat = hand.toAct ?? 0;
        hand.act(decide(styles[seat % styles.length] as Bot, hand.view(), rng));
        guard += 1;
        if (guard > 300) throw new Error('The hand did not end');
      }
      expect(hand.seats.reduce((sum, seat) => sum + seat.stack, 0)).toBe(6000);
    }
  });

  it('gives the same move for the same seed', () => {
    const hand = sixHanded('Kd Qc', 'Qh Qd');
    const first = decide(BOTS.maniac, hand.view(), createRng(9));
    const second = decide(BOTS.maniac, hand.view(), createRng(9));
    expect(first).toEqual(second);
  });
});
