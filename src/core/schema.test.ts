import { describe, expect, it } from 'vitest';
import type { PositionGroup } from './positions';
import {
  openRaiseSize,
  postflopAdvice,
  postflopRule,
  preflopAdvice,
  reraiseSize,
  type PostflopSpot,
  type PreflopSituation,
} from './schema';

const pre = (handClass: string, position: PositionGroup, situation: PreflopSituation): string =>
  preflopAdvice(handClass, position, situation);

const spot = (overrides: Partial<PostflopSpot>): PostflopSpot => ({
  made: 'nothing',
  outs: 0,
  cardsToCome: 1,
  potBeforeCall: 100,
  toCall: 0,
  streetsBet: 0,
  facingRaise: false,
  callEndsBetting: false,
  ...overrides,
});

describe('preflopAdvice when nobody has raised', () => {
  it('opens only the strongest hands from an early seat', () => {
    for (const handClass of ['77', 'AA', 'AKo', 'AQo', 'AJs', 'KQs']) {
      expect(pre(handClass, 'early', 'unopened')).toBe('raise');
    }
    for (const handClass of ['66', 'AJo', 'KQo', 'ATs', 'JTs', '72o']) {
      expect(pre(handClass, 'early', 'unopened')).toBe('fold');
    }
  });

  it('adds more hands from a middle seat', () => {
    for (const handClass of ['55', '66', 'AJo', 'KQo', 'ATs', 'KJs', 'QJs', 'JTs']) {
      expect(pre(handClass, 'middle', 'unopened')).toBe('raise');
    }
    for (const handClass of ['44', 'ATo', 'T9s', 'A9s', 'KJo']) {
      expect(pre(handClass, 'middle', 'unopened')).toBe('fold');
    }
  });

  it('adds every pair, suited aces and more big cards from a late seat', () => {
    for (const handClass of ['22', 'A2s', 'A9s', 'ATo', 'KJo', 'QJo', 'KTo', 'KTs']) {
      expect(pre(handClass, 'late', 'unopened')).toBe('raise');
    }
    for (const handClass of ['QTs', 'K9s', '98s', 'A9o', '72o']) {
      expect(pre(handClass, 'late', 'unopened')).toBe('fold');
    }
  });

  it('plays the small blind like a middle seat', () => {
    expect(pre('55', 'sb', 'unopened')).toBe('raise');
    expect(pre('44', 'sb', 'unopened')).toBe('fold');
  });

  it('checks the big blind for free unless the hand is strong', () => {
    expect(pre('72o', 'bb', 'limped')).toBe('check');
    expect(pre('AA', 'bb', 'limped')).toBe('raise');
    expect(pre('66', 'bb', 'limped')).toBe('check');
  });

  it('never just calls after others only called', () => {
    expect(pre('KQs', 'late', 'limped')).toBe('raise');
    expect(pre('98s', 'late', 'limped')).toBe('fold');
  });
});

describe('preflopAdvice against a raise', () => {
  it('reraises the very best hands', () => {
    for (const handClass of ['QQ', 'KK', 'AA', 'AKs', 'AKo']) {
      expect(pre(handClass, 'late', 'facingRaise')).toBe('raise');
    }
  });

  it('calls with the next tier', () => {
    for (const handClass of ['TT', 'JJ', 'AQo', 'AQs', 'AJs', 'KQs']) {
      expect(pre(handClass, 'bb', 'facingRaise')).toBe('call');
    }
  });

  it('folds everything else', () => {
    for (const handClass of ['99', 'AJo', 'KQo', '22', '72o']) {
      expect(pre(handClass, 'late', 'facingRaise')).toBe('fold');
    }
  });

  it('continues against a reraise only with the top hands', () => {
    expect(pre('AA', 'early', 'facingReraise')).toBe('raise');
    expect(pre('KK', 'early', 'facingReraise')).toBe('raise');
    expect(pre('QQ', 'early', 'facingReraise')).toBe('call');
    expect(pre('AKo', 'early', 'facingReraise')).toBe('call');
    expect(pre('JJ', 'early', 'facingReraise')).toBe('fold');
  });
});

describe('bet sizes', () => {
  it('opens to three big blinds plus one per caller', () => {
    expect(openRaiseSize(10, 0)).toBe(30);
    expect(openRaiseSize(10, 2)).toBe(50);
  });

  it('reraises to three times the bet faced', () => {
    expect(reraiseSize(30)).toBe(90);
  });
});

describe('postflopAdvice', () => {
  it('bets two thirds of the pot with a strong hand', () => {
    expect(postflopAdvice(spot({ made: 'strong' }))).toEqual({ action: 'bet', potFraction: 2 / 3 });
  });

  it('raises a bet with a strong hand', () => {
    expect(postflopAdvice(spot({ made: 'strong', potBeforeCall: 150, toCall: 50 })).action).toBe('raise');
  });

  it('bets top pair on two streets and then stops', () => {
    expect(postflopAdvice(spot({ made: 'topPair', streetsBet: 0 })).action).toBe('bet');
    expect(postflopAdvice(spot({ made: 'topPair', streetsBet: 1 })).action).toBe('bet');
    expect(postflopAdvice(spot({ made: 'topPair', streetsBet: 2 })).action).toBe('check');
  });

  it('calls a normal bet with top pair but gives up against a raise or an overbet', () => {
    expect(postflopAdvice(spot({ made: 'topPair', potBeforeCall: 166, toCall: 66 })).action).toBe('call');
    expect(postflopAdvice(spot({ made: 'topPair', potBeforeCall: 300, toCall: 100, facingRaise: true })).action).toBe(
      'fold',
    );
    expect(postflopAdvice(spot({ made: 'topPair', potBeforeCall: 400, toCall: 300 })).action).toBe('fold');
  });

  it('calls a raise with top pair when the raise leaves no more betting and the price is fair', () => {
    const allIn = { made: 'topPair', facingRaise: true, callEndsBetting: true } as const;
    // 536 to call into 1464: a little over a quarter of the pot after the call.
    expect(postflopAdvice(spot({ ...allIn, potBeforeCall: 1464, toCall: 536 })).action).toBe('call');
    // An all-in far bigger than the pot is still too dear.
    expect(postflopAdvice(spot({ ...allIn, potBeforeCall: 500, toCall: 400 })).action).toBe('fold');
    // A raise that leaves chips to bet on later streets is still a fold.
    expect(postflopAdvice(spot({ made: 'topPair', facingRaise: true, potBeforeCall: 403, toCall: 146 })).action).toBe('fold');
  });

  it('never bets a weak pair and calls only small bets with it', () => {
    expect(postflopAdvice(spot({ made: 'weakPair' })).action).toBe('check');
    expect(postflopAdvice(spot({ made: 'weakPair', potBeforeCall: 130, toCall: 30 })).action).toBe('call');
    expect(postflopAdvice(spot({ made: 'weakPair', potBeforeCall: 170, toCall: 70 })).action).toBe('fold');
  });

  // A draw with fewer than eight cards: the big-draw rule does not apply, only chance against price.
  it('calls with a small draw only when the chance beats the price', () => {
    expect(postflopAdvice(spot({ made: 'draw', outs: 7, potBeforeCall: 150, toCall: 50 })).action).toBe('fold');
    expect(postflopAdvice(spot({ made: 'draw', outs: 7, potBeforeCall: 450, toCall: 50 })).action).toBe('call');
  });

  it('calls bets up to three quarters of the pot with a big draw before the river', () => {
    // A bet of 66 into 100.
    const twoThirds = { made: 'draw', potBeforeCall: 166, toCall: 66 } as const;
    expect(postflopAdvice(spot({ ...twoThirds, outs: 9, cardsToCome: 1 })).action).toBe('call');
    expect(postflopAdvice(spot({ ...twoThirds, outs: 8, cardsToCome: 2 })).action).toBe('call');
    expect(postflopAdvice(spot({ ...twoThirds, outs: 4, cardsToCome: 1 })).action).toBe('fold');
    // A bet the size of the pot is too dear even for a big draw.
    expect(postflopAdvice(spot({ made: 'draw', outs: 9, potBeforeCall: 300, toCall: 150 })).action).toBe('fold');
  });

  it('uses the two-card chance only when the call ends the betting', () => {
    const flop = { made: 'draw' as const, outs: 7, cardsToCome: 2 as const, potBeforeCall: 150, toCall: 50 };
    expect(postflopAdvice(spot({ ...flop, callEndsBetting: false })).action).toBe('fold');
    expect(postflopAdvice(spot({ ...flop, callEndsBetting: true })).action).toBe('call');
  });

  it('checks a draw when nobody has bet', () => {
    expect(postflopAdvice(spot({ made: 'draw', outs: 9 })).action).toBe('check');
  });

  it('checks or folds with nothing', () => {
    expect(postflopAdvice(spot({ made: 'nothing' })).action).toBe('check');
    expect(postflopAdvice(spot({ made: 'nothing', potBeforeCall: 150, toCall: 50 })).action).toBe('fold');
  });

  it('folds nothing to any bet, however cheap', () => {
    expect(postflopAdvice(spot({ made: 'nothing', outs: 3, cardsToCome: 1, potBeforeCall: 205, toCall: 5 })).action).toBe(
      'fold',
    );
  });

  it('lets a weak pair call when its draw beats the price', () => {
    const pricey = { made: 'weakPair' as const, potBeforeCall: 150, toCall: 40 };
    expect(postflopAdvice(spot({ ...pricey, outs: 0 })).action).toBe('fold');
    expect(postflopAdvice(spot({ ...pricey, outs: 15 })).action).toBe('call');
  });
});

describe('postflopRule', () => {
  const made = ['strong', 'topPair', 'weakPair', 'draw', 'nothing'] as const;

  it('always agrees with postflopAdvice, and the number it names decides the call', () => {
    for (const holding of made) {
      for (const outs of [0, 4, 9]) {
        for (const cardsToCome of [0, 1, 2] as const) {
          for (const toCall of [0, 10, 25, 50, 100, 150]) {
            for (const facingRaise of [false, true]) {
              for (const callEndsBetting of [false, true]) {
                const shape = spot({ made: holding, outs, cardsToCome, potBeforeCall: 100 + toCall, toCall, facingRaise, callEndsBetting });
                const rule = postflopRule(shape);
                expect(rule.action).toBe(postflopAdvice(shape).action);
                const price = toCall / (100 + 2 * toCall);
                if (rule.decidedBy === 'drawOdds') expect(rule.action === 'call').toBe((rule.drawChance ?? 0) > price);
                if (rule.decidedBy === 'priceLimit') expect(rule.action === 'call').toBe(price <= (rule.priceLimit ?? 0) + 1e-9);
              }
            }
          }
        }
      }
    }
  });

  it('names the price limit of a pair and the draw odds of a draw', () => {
    expect(postflopRule(spot({ made: 'weakPair', toCall: 50, potBeforeCall: 150 }))).toMatchObject({ decidedBy: 'priceLimit', priceLimit: 0.2, action: 'fold' });
    expect(postflopRule(spot({ made: 'topPair', toCall: 50, potBeforeCall: 150 }))).toMatchObject({ decidedBy: 'priceLimit', action: 'call' });
    expect(postflopRule(spot({ made: 'draw', outs: 4, toCall: 50, potBeforeCall: 150 }))).toMatchObject({ decidedBy: 'drawOdds', drawChance: 0.08, action: 'fold' });
    expect(postflopRule(spot({ made: 'strong', toCall: 50, potBeforeCall: 150 }))).toMatchObject({ decidedBy: 'holding', action: 'raise' });
  });
});
