import { describe, expect, it } from 'vitest';
import { formatCard } from '../core/cards';
import type { PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { call, check, fold, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import { buildTimeline, buttonSeatOf } from './timeline';

/** Heads-up hand: the hero is seat 0 (button and small blind) with aces, the opponent holds kings. */
function headsUp(actions: PlayerAction[], stacks = [1000, 1000]): HandRecord {
  const hand = table(stacks, { deck: stackedDeck(['As Ad', 'Kh Kc'], '2c 7d 9h Js 3s') });
  play(hand, actions);
  if (!hand.finished) throw new Error('The test hand is not finished');
  return recordHand(hand, 0, 'test', 0);
}

const SHOWDOWN: PlayerAction[] = [raiseTo(30), call, check, check, check, check, check, check];

describe('buildTimeline', () => {
  it('opens with the blinds posted and nothing else', () => {
    const [opening] = buildTimeline(headsUp(SHOWDOWN));
    expect(opening).toMatchObject({ street: 'preflop', pot: 15, board: [], action: null, decision: null, closing: false });
    expect(opening?.seats.map((seat) => seat.streetBet)).toEqual([5, 10]);
    expect(opening?.seats.map((seat) => seat.stack)).toEqual([995, 990]);
  });

  it('adds one step per action and a closing step', () => {
    const steps = buildTimeline(headsUp(SHOWDOWN));
    expect(steps).toHaveLength(1 + SHOWDOWN.length + 1);
    expect(steps.filter((step) => step.closing)).toHaveLength(1);
    expect(steps.at(-1)?.closing).toBe(true);
  });

  it('shows the table as it stood right after each action', () => {
    const steps = buildTimeline(headsUp(SHOWDOWN));
    expect(steps[1]).toMatchObject({ pot: 40, action: { seat: 0, type: 'raise', to: 30 } });
    expect(steps[1]?.seats[0]).toMatchObject({ stack: 970, streetBet: 30, lastAction: 'raise' });
    expect(steps[2]).toMatchObject({ pot: 60, action: { seat: 1, type: 'call' } });
  });

  it('reveals the board street by street', () => {
    const boards = buildTimeline(headsUp(SHOWDOWN)).map((step) => step.board.length);
    expect(boards).toEqual([0, 0, 0, 3, 3, 4, 4, 5, 5, 5]);
  });

  it('clears the bets and last moves when a new street starts', () => {
    const steps = buildTimeline(headsUp(SHOWDOWN));
    expect(steps[3]).toMatchObject({ street: 'flop' });
    expect(steps[3]?.seats.map((seat) => seat.streetBet)).toEqual([0, 0]);
    expect(steps[3]?.seats.map((seat) => seat.lastAction)).toEqual([null, 'check']);
  });

  it('attaches the schema verdict to the hero decisions only', () => {
    const steps = buildTimeline(headsUp(SHOWDOWN));
    const judged = steps.map((step) => step.decision !== null);
    expect(judged).toEqual([false, true, false, false, true, false, true, false, true, false]);
    expect(steps[1]?.decision).toMatchObject({ street: 'preflop', action: 'raise', followsSchema: true });
    expect(steps[4]?.decision).toMatchObject({ street: 'flop', action: 'check', advice: 'bet', followsSchema: false });
  });

  it('keeps a folded player folded on later steps', () => {
    const steps = buildTimeline(headsUp([call, check, raiseTo(100), fold]));
    expect(steps.at(-2)?.seats[0]).toMatchObject({ folded: true, lastAction: 'fold' });
    expect(steps.at(-1)?.seats[0]?.folded).toBe(true);
  });

  it('shows no moves in the closing step except folds', () => {
    const showdown = buildTimeline(headsUp(SHOWDOWN)).at(-1);
    expect(showdown?.seats.map((seat) => seat.lastAction)).toEqual([null, null]);
    const folded = buildTimeline(headsUp([call, check, raiseTo(100), fold])).at(-1);
    expect(folded?.seats.map((seat) => seat.lastAction)).toEqual(['fold', null]);
  });

  it('leaves a returned bet out of the closing pot', () => {
    const steps = buildTimeline(headsUp([call, check, raiseTo(100), fold]));
    expect(steps.at(-2)?.pot).toBe(120);
    expect(steps.at(-1)).toMatchObject({ closing: true, pot: 20 });
  });

  it('shows the full board in the closing step of an all-in before the flop', () => {
    const steps = buildTimeline(headsUp([raiseTo(1000), call]));
    expect(steps.at(-2)?.board).toEqual([]);
    expect(steps.at(-1)?.board.map(formatCard)).toEqual(['2c', '7d', '9h', 'Js', '3s']);
    expect(steps.at(-2)?.seats.map((seat) => seat.allIn)).toEqual([true, true]);
  });

  it('does not call a player with chips left all-in', () => {
    const steps = buildTimeline(headsUp(SHOWDOWN));
    expect(steps.every((step) => step.seats.every((seat) => !seat.allIn))).toBe(true);
  });
});

describe('buttonSeatOf', () => {
  it('is the small blind heads-up', () => {
    expect(buttonSeatOf(headsUp(SHOWDOWN))).toBe(0);
  });

  it('is the seat before the small blind at a bigger table', () => {
    const hand = table([1000, 1000, 1000, 1000, 1000, 1000], { button: 4 });
    play(hand, [fold, fold, fold, fold, fold]);
    expect(buttonSeatOf(recordHand(hand, 0, 'test', 0))).toBe(4);
  });
});
