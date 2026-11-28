import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import type { DecisionView, PlayerAction } from '../game/engine';
import { recordHand, type HandRecord } from '../game/record';
import { call, check, fold, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import { replayHero, type HeroDecision } from './replay';

const BOARD = 'As 7h 2d 3s 4c';

/** Heads-up hand: the hero is seat 0 (button and small blind), the opponent holds 9c 8c. */
function headsUp(hero: string, actions: PlayerAction[], board = BOARD): HandRecord {
  const hand = table([1000, 1000], { deck: stackedDeck([hero, '9c 8c'], board) });
  play(hand, actions);
  if (!hand.finished) play(hand, [fold]);
  return recordHand(hand, 0, 'test', 0);
}

/** Six-handed hand: the hero is seat 4 (middle), seat 3 (early) holds aces. */
function sixHanded(hero: string, actions: PlayerAction[]): HandRecord {
  const deck = stackedDeck(['2c 3d', '4c 5d', '6c 8d', 'Ac Ad', hero, '9c Td'], 'Ks 7h 2s Tc 4h');
  const hand = table([1000, 1000, 1000, 1000, 1000, 1000], { deck });
  play(hand, actions);
  while (!hand.finished) hand.act(hand.legal().canCheck ? check : fold);
  return recordHand(hand, 4, 'test', 0);
}

const summary = (decisions: HeroDecision[]): string[] =>
  decisions.map((decision) => `${decision.street}:${decision.action}:${decision.advice}:${String(decision.followsSchema)}`);

describe('replayHero before the flop', () => {
  it('flags a call where the schema says raise or fold', () => {
    const [first] = replayHero(sixHanded('7s 2h', [call, call]));
    expect(first).toMatchObject({
      street: 'preflop',
      handClass: '72o',
      position: 'middle',
      situation: 'limped',
      action: 'call',
      advice: 'fold',
      followsSchema: false,
    });
  });

  it('accepts a raise with a hand from the range', () => {
    const [first] = replayHero(sixHanded('Kh Qh', [fold, raiseTo(30)]));
    expect(first).toMatchObject({ situation: 'unopened', action: 'raise', advice: 'raise', followsSchema: true });
  });

  it('reads a raise in front as facing a raise', () => {
    const [first] = replayHero(sixHanded('9h 9d', [raiseTo(30), call]));
    expect(first).toMatchObject({ situation: 'facingRaise', action: 'call', advice: 'fold', followsSchema: false, toCall: 30 });
  });

  it('reads a second raise as facing a reraise', () => {
    const decisions = replayHero(sixHanded('Qh Qd', [raiseTo(30), raiseTo(90), fold, fold, fold, fold, raiseTo(250), call]));
    expect(summary(decisions).slice(0, 2)).toEqual(['preflop:raise:raise:true', 'preflop:call:call:true']);
    expect(decisions[1]).toMatchObject({ situation: 'facingReraise' });
  });

  it('accepts a free check in the big blind with a weak hand', () => {
    const deck = stackedDeck(['2c 3d', '4c 5d', '7s 2h'], 'Ks 9h 8s Jd 4h');
    const hand = table([1000, 1000, 1000], { deck });
    play(hand, [call, call, check, check, check, check, check, check, check, check, check, check]);
    const [first] = replayHero(recordHand(hand, 2, 'test', 0));
    expect(first).toMatchObject({ position: 'bb', action: 'check', advice: 'check', followsSchema: true });
  });

  it('returns nothing when the hero never had a decision', () => {
    const hand = table([1000, 1000, 1000], { deck: stackedDeck(['2c 3d', '4c 5d', '7s 2h'], 'Ks 9h 8s Jd 4h') });
    play(hand, [fold, fold]);
    expect(replayHero(recordHand(hand, 2, 'test', 0))).toEqual([]);
  });
});

describe('replayHero after the flop', () => {
  it('flags a check with top pair and accepts the later bet', () => {
    const decisions = replayHero(headsUp('Ah Kd', [call, check, check, check, check, raiseTo(13)]));
    expect(summary(decisions)).toEqual(['preflop:call:raise:false', 'flop:check:bet:false', 'turn:bet:bet:true']);
    expect(decisions[1]).toMatchObject({ spot: { made: 'topPair', potBeforeCall: 20, toCall: 0 } });
  });

  it('flags a call of a big bet with a weak pair', () => {
    const decisions = replayHero(headsUp('Kh 7d', [call, check, raiseTo(20), call], 'Ad 7c 2s 9h 3d'));
    expect(decisions[1]).toMatchObject({
      street: 'flop',
      action: 'call',
      advice: 'fold',
      followsSchema: false,
      spot: { made: 'weakPair', potBeforeCall: 40, toCall: 20 },
    });
  });

  it('counts the streets already bet, so the third bet with top pair is flagged', () => {
    const decisions = replayHero(
      headsUp('Ah Kd', [raiseTo(30), call, check, raiseTo(40), call, check, raiseTo(90), call, check, raiseTo(200)]),
    );
    expect(summary(decisions).slice(1)).toEqual(['flop:bet:bet:true', 'turn:bet:bet:true', 'river:bet:check:false']);
    expect(decisions[3]).toMatchObject({ spot: { streetsBet: 2, cardsToCome: 0 } });
  });

  it('notices a raise against the hero bet', () => {
    const decisions = replayHero(headsUp('Ah Kd', [call, check, check, raiseTo(13), raiseTo(50), call]));
    expect(decisions[2]).toMatchObject({
      street: 'flop',
      action: 'call',
      advice: 'fold',
      followsSchema: false,
      spot: { facingRaise: true, toCall: 37, potBeforeCall: 83 },
    });
  });

  it('accepts a call when raising is impossible because the bet is all-in', () => {
    const decisions = replayHero(headsUp('Ah 7d', [call, check, raiseTo(990), call]));
    expect(decisions[1]).toMatchObject({
      action: 'call',
      advice: 'raise',
      followsSchema: true,
      spot: { made: 'strong', callEndsBetting: true },
    });
  });

  it('points every decision at the action it judges', () => {
    const record = headsUp('Ah Kd', [call, check, check, raiseTo(13), raiseTo(50), call]);
    for (const decision of replayHero(record)) {
      expect(record.actions[decision.actionIndex]).toMatchObject({ seat: 0, type: decision.action, street: decision.street });
    }
    expect(replayHero(record).map((decision) => decision.actionIndex)).toEqual([2, 5, 7]);
  });

  it('shows the board as it was at each decision', () => {
    const decisions = replayHero(headsUp('Ah Kd', [call, check, check, check, check, check, check, check]));
    const boards = decisions.flatMap((decision) => (decision.street === 'preflop' ? [] : [decision.board.length]));
    expect(boards).toEqual([3, 4, 5]);
  });
});

describe('replayHero and raising rights', () => {
  it('accepts a call when a short all-in did not reopen raising', () => {
    const deck = stackedDeck(['Qc Jc', 'Ah 7d', '9c 8c'], 'As 7h 2d 3s 4c');
    const hand = table([1000, 1000, 160], { deck });
    play(hand, [call, call, check, raiseTo(100), raiseTo(150), call]);
    expect(hand.legal().canRaise).toBe(false);
    hand.act(call);
    while (!hand.finished) hand.act(check);

    const flop = replayHero(recordHand(hand, 1, 'test', 0)).filter((decision) => decision.street === 'flop');
    expect(flop.map((decision) => decision.action)).toEqual(['bet', 'call']);
    expect(flop[1]).toMatchObject({ advice: 'raise', couldRaise: false, followsSchema: true });
  });

  it('still flags a call when raising was open', () => {
    const decisions = replayHero(headsUp('Ah 7d', [call, check, raiseTo(20), call]));
    expect(decisions[1]).toMatchObject({ advice: 'raise', couldRaise: true, followsSchema: false });
  });

  it('counts a free check as following a fold advice outside the big blind', () => {
    // A late seat that posted a dead big blind can check before the flop; the schema only knows "fold" there.
    const record = recordHand(
      (() => {
        const hand = table([1000, 1000], { deck: stackedDeck(['7s 2h', '9c 8c'], 'As Kh Qd 3s 4c') });
        play(hand, [call, check, check, check, check, check, check, check]);
        return hand;
      })(),
      0,
      'test',
      0,
    );
    record.seats = record.seats.map((seat, index) => (index === 0 ? { ...seat, position: 'late' } : seat));
    record.actions = record.actions.map((action) =>
      action.seat === 0 && action.type === 'post' ? { ...action, amount: 10, to: 10 } : action,
    ).filter((action) => !(action.seat === 0 && action.street === 'preflop' && action.type === 'call'));
    record.actions.splice(2, 0, { street: 'preflop', seat: 0, type: 'check', amount: 0, to: 10 });

    const [first] = replayHero(record);
    expect(first).toMatchObject({ position: 'late', toCall: 0, action: 'check', advice: 'fold', followsSchema: true });
  });
});

describe('replayHero against the engine', () => {
  interface Facts {
    street: string;
    toCall: number;
    pot: number | null;
    situation: string | null;
    streetsBet: number | null;
    facingRaise: boolean | null;
    callEndsBetting: boolean | null;
    couldRaise: boolean;
  }

  const factsOfView = (view: DecisionView): Facts => {
    const preflop = view.street === 'preflop';
    return {
      street: view.street,
      toCall: view.toCall,
      pot: preflop ? null : view.pot,
      situation: preflop ? view.situation : null,
      streetsBet: preflop ? null : view.streetsBet,
      facingRaise: preflop ? null : view.facingRaise,
      callEndsBetting: preflop ? null : view.callEndsBetting,
      couldRaise: view.legal.canRaise,
    };
  };

  const factsOfDecision = (decision: HeroDecision): Facts =>
    decision.street === 'preflop'
      ? {
          street: 'preflop',
          toCall: decision.toCall,
          pot: null,
          situation: decision.situation,
          streetsBet: null,
          facingRaise: null,
          callEndsBetting: null,
          couldRaise: decision.couldRaise,
        }
      : {
          street: decision.street,
          toCall: decision.spot.toCall,
          pot: decision.spot.potBeforeCall,
          situation: null,
          streetsBet: decision.spot.streetsBet,
          facingRaise: decision.spot.facingRaise,
          callEndsBetting: decision.spot.callEndsBetting,
          couldRaise: decision.couldRaise,
        };

  it('rebuilds exactly what the hero saw at every decision of random hands', () => {
    const rng = createRng(2026);
    let compared = 0;
    for (let round = 0; round < 1500; round += 1) {
      const players = 2 + Math.floor(rng() * 5);
      const stacks = Array.from(Array(players).keys()).map(() => 1 + Math.floor(rng() * rng() * 1500));
      const hero = Math.floor(rng() * players);
      const hand = table(stacks, { rng, button: Math.floor(rng() * players) });
      const seen: Facts[] = [];
      while (!hand.finished) {
        if (hand.toAct === hero) seen.push(factsOfView(hand.view()));
        const legal = hand.legal();
        const roll = rng();
        if (legal.canRaise && roll < 0.35) {
          const span = legal.maxRaiseTo - legal.minRaiseTo;
          hand.act(raiseTo(legal.minRaiseTo + Math.floor(rng() * rng() * (span + 1))));
        } else if (legal.canCheck) {
          hand.act(check);
        } else {
          hand.act(roll < 0.45 ? fold : call);
        }
      }
      const rebuilt = replayHero(recordHand(hand, hero, 'test', 0)).map(factsOfDecision);
      expect(rebuilt).toEqual(seen);
      compared += seen.length;
    }
    expect(compared).toBeGreaterThan(2000);
  });
});
