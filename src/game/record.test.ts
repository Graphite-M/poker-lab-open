import { describe, expect, it } from 'vitest';
import { formatCard } from '../core/cards';
import { isHandRecord, recordHand, type HandRecord } from './record';
import { call, check, play, raiseTo, stackedDeck, table } from './testSupport';

describe('recordHand', () => {
  const finishedHand = () => {
    const hand = table([1000, 1000], { deck: stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s') });
    play(hand, [raiseTo(30), call, check, check, check, check, check, check]);
    return hand;
  };

  it('keeps what the hero held, where they sat and what they won', () => {
    const record = recordHand(finishedHand(), 0, 'h1', 1700000000000);
    expect(record).toMatchObject({
      id: 'h1',
      source: 'sparring',
      playedAt: 1700000000000,
      smallBlind: 5,
      bigBlind: 10,
      heroSeat: 0,
      heroNet: 30,
      wentToShowdown: true,
    });
    expect(record.heroCards.map(formatCard)).toEqual(['As', 'Ad']);
    expect(record.board.map(formatCard)).toEqual(['2c', '7d', '9h', 'Js', '3s']);
    expect(record.seats.map((seat) => seat.position)).toEqual(['sb', 'bb']);
    expect(record.seats.map((seat) => seat.startStack)).toEqual([1000, 1000]);
  });

  it('keeps every action in order, starting with the blinds', () => {
    const record = recordHand(finishedHand(), 1, 'h2', 0);
    expect(record.actions.slice(0, 4).map((action) => `${String(action.seat)}:${action.type}:${String(action.amount)}`)).toEqual([
      '0:post:5',
      '1:post:10',
      '0:raise:25',
      '1:call:20',
    ]);
    expect(record.heroNet).toBe(-30);
  });

  it('is detached from the live hand', () => {
    const hand = finishedHand();
    const record = recordHand(hand, 0, 'h3', 0);
    hand.board.length = 0;
    expect(record.board).toHaveLength(5);
  });

  it('keeps the cards turned over at a showdown, by seat', () => {
    const record = recordHand(finishedHand(), 0, 'h5', 0);
    expect(record.revealed?.map((cards) => cards?.map(formatCard))).toEqual([
      ['As', 'Ad'],
      ['Kh', 'Kc'],
    ]);
  });

  it('keeps no cards when the hand ends without a showdown', () => {
    const hand = table([1000, 1000], { deck: stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s') });
    play(hand, [raiseTo(30), { type: 'fold' }]);
    expect(recordHand(hand, 0, 'h6', 0).revealed).toEqual([null, null]);
  });

  it('does not show the cards of a player who folded before the showdown', () => {
    const deck = stackedDeck(['As Ad', 'Kh Kc', 'Qh Qc'], '2c 7d 9h Js 3s');
    const hand = table([1000, 1000, 1000], { deck });
    play(hand, [call, { type: 'fold' }, check, check, check, check, check, check, check]);
    expect(recordHand(hand, 0, 'h7', 0).revealed?.map((cards) => cards !== null)).toEqual([true, false, true]);
  });

  it('keeps what every seat won or lost', () => {
    const record = recordHand(finishedHand(), 1, 'h8', 0);
    expect(record.nets).toEqual([30, -30]);
    expect(record.nets?.[record.heroSeat]).toBe(record.heroNet);
  });

  it('refuses a hand that is still being played', () => {
    const hand = table([1000, 1000]);
    expect(() => recordHand(hand, 0, 'h4', 0)).toThrow(/finished/i);
  });
});

describe('isHandRecord', () => {
  const valid = (): HandRecord => {
    const hand = table([1000, 1000], { deck: stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s') });
    play(hand, [raiseTo(30), call, check, check, check, check, check, check]);
    return recordHand(hand, 0, 'h1', 1700000000000);
  };
  const broken = (change: (record: Record<string, unknown>) => void): unknown => {
    const copy = JSON.parse(JSON.stringify(valid())) as Record<string, unknown>;
    change(copy);
    return copy;
  };

  it('accepts a recorded hand, also after a round trip through JSON', () => {
    expect(isHandRecord(valid())).toBe(true);
    expect(isHandRecord(JSON.parse(JSON.stringify(valid())))).toBe(true);
  });

  it('accepts a hand saved before shown cards were recorded', () => {
    expect(isHandRecord(broken((record) => { delete record.revealed; }))).toBe(true);
  });

  it('rejects shown cards that do not fit the table', () => {
    expect(isHandRecord(broken((record) => { record.revealed = [null]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.revealed = [[1, 99], null]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.revealed = [[1], null]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.revealed = 'none'; }))).toBe(false);
  });

  it('accepts a hand saved before the results of all seats were recorded', () => {
    expect(isHandRecord(broken((record) => { delete record.nets; }))).toBe(true);
  });

  it('rejects results that do not fit the table', () => {
    expect(isHandRecord(broken((record) => { record.nets = [30]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.nets = [30, 'x']; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.nets = {}; }))).toBe(false);
  });

  it('rejects things that are not hands', () => {
    for (const junk of [null, undefined, 'text', 42, [], {}]) expect(isHandRecord(junk)).toBe(false);
  });

  it('rejects a seat in an unknown position', () => {
    expect(isHandRecord(broken((record) => { record.seats = [{ name: 'A', position: 'dealer', startStack: 1000 }, { name: 'B', position: 'bb', startStack: 1000 }]; }))).toBe(false);
  });

  it('rejects cards that do not exist or repeat', () => {
    expect(isHandRecord(broken((record) => { record.heroCards = [51, 52]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.heroCards = [7, 7]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.board = [1, 2, 3, 4, 5, 6]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.board = ['As', 'Kd', 'Qc']; }))).toBe(false);
  });

  it('rejects a hero seat outside the table', () => {
    expect(isHandRecord(broken((record) => { record.heroSeat = 2; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.heroSeat = 0.5; }))).toBe(false);
  });

  it('rejects damaged actions', () => {
    expect(isHandRecord(broken((record) => { record.actions = [{ street: 'preflop', seat: 9, type: 'call', amount: 10, to: 10 }]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.actions = [{ street: 'showdown', seat: 0, type: 'call', amount: 10, to: 10 }]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.actions = [{ street: 'flop', seat: 0, type: 'jump', amount: 10, to: 10 }]; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.actions = [{ street: 'flop', seat: 0, type: 'bet', amount: -5, to: 10 }]; }))).toBe(false);
  });

  it('rejects blinds or results that are not usable numbers', () => {
    expect(isHandRecord(broken((record) => { record.bigBlind = 0; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.heroNet = 'a lot'; }))).toBe(false);
    expect(isHandRecord(broken((record) => { record.playedAt = null; }))).toBe(false);
  });
});
