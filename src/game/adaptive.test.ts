import { describe, expect, it } from 'vitest';
import { createRng } from '../core/cards';
import { BOTS, decide } from './bots';
import { recordHand } from './record';
import { call, check, fold, play, raiseTo, stackedDeck, table } from './testSupport';
import {
  adaptProfileToHero,
  createHeroTendencies,
  createStyleAgent,
  summarizeAdaptation,
  updateHeroTendencies,
  type HeroTendencies,
} from './adaptive';

const JARGON_PATTERN = /\b(VPIP|PFR|BB|Nit|Station|3-bet|C-bet|EV|equity|GTO|Nash)\b/i;

describe('Online session adaptation', () => {
  it('stays neutral with null read when fewer than minimum observations exist', () => {
    const fresh = createHeroTendencies();
    const adapted = adaptProfileToHero(BOTS.solid.profile, fresh);
    expect(adapted.effective).toEqual(BOTS.solid.profile);
    expect(adapted.adaptationTag).toBeNull();
    expect(adapted.explanation).toBeNull();
  });

  it('increases flop stab bluffing and steals blinds when Hero over-folds, without multi-barrel spew', () => {
    const overFolding: HeroTendencies = {
      heroFoldPost: 14,
      heroFaceBetPost: 18,
      heroFoldPre: 16,
      heroFaceRaisePre: 16,
      heroBetRaisePost: 4,
      heroActPost: 18,
      handsTracked: 18,
    };
    const flopStab = adaptProfileToHero(BOTS.solid.profile, overFolding, {
      heroInPot: true,
      street: 'flop',
      canCheck: true,
      opponents: 1,
      situation: 'unopened',
      heroInBlinds: true,
    });
    const riverFacingBet = adaptProfileToHero(BOTS.solid.profile, overFolding, {
      heroInPot: true,
      street: 'river',
      canCheck: false,
      opponents: 1,
    });
    expect(flopStab.effective.bluff).toBeGreaterThan(BOTS.solid.profile.bluff);
    expect(flopStab.effective.enter.late).toBeLessThan(BOTS.solid.profile.enter.late);
    expect(riverFacingBet.effective.bluff).toBeLessThan(BOTS.solid.profile.bluff);
    // Betting 4 times in 18 is within noise of the baseline, so the agents do not read the player as passive.
    expect(riverFacingBet.effective.callMargin).toBe(BOTS.solid.profile.callMargin);
    expect(flopStab.adaptationTag).toBe('You fold to bets');
    expect(flopStab.explanation).not.toBeNull();
    expect(flopStab.explanation).not.toMatch(JARGON_PATTERN);
  });

  it('cuts bluffs, value-bets thinner, and bets bigger when Hero over-calls', () => {
    const overCalling: HeroTendencies = {
      heroFoldPost: 1,
      heroFaceBetPost: 80,
      heroFoldPre: 14,
      heroFaceRaisePre: 16,
      heroBetRaisePost: 12,
      heroActPost: 40,
      handsTracked: 40,
    };
    const result = adaptProfileToHero(BOTS.solid.profile, overCalling, { heroInPot: true, street: 'flop', canCheck: true, opponents: 1 });
    expect(result.effective.bluff).toBeLessThan(BOTS.solid.profile.bluff);
    expect(result.effective.valueThreshold).toBeLessThan(BOTS.solid.profile.valueThreshold);
    expect(result.effective.betSize).toBeGreaterThan(BOTS.solid.profile.betSize);
    expect(result.adaptationTag).toBe('You call bets');
    expect(result.explanation).not.toBeNull();
    expect(result.explanation).not.toMatch(JARGON_PATTERN);
  });

  it('widens preflop calls, cuts bluffs, and bets big for value when Hero over-bets / bluffs post-flop', () => {
    const overAggro: HeroTendencies = {
      heroFoldPost: 4,
      heroFaceBetPost: 16,
      heroFoldPre: 11,
      heroFaceRaisePre: 16,
      heroBetRaisePost: 16,
      heroActPost: 20,
      handsTracked: 16,
    };
    const result = adaptProfileToHero(BOTS.solid.profile, overAggro, { heroInPot: true, street: 'flop', canCheck: false, opponents: 1 });
    expect(result.effective.callRaise).toBeLessThan(BOTS.solid.profile.callRaise);
    expect(result.effective.bluff).toBeLessThan(BOTS.solid.profile.bluff);
    expect(result.effective.betSize).toBeGreaterThan(BOTS.solid.profile.betSize);
    expect(result.adaptationTag).toBe('You bet a lot');
    expect(result.explanation).not.toBeNull();
    expect(result.explanation).not.toMatch(JARGON_PATTERN);
  });

  it('gives a player close to the calibrated baseline no read and leaves the agents unchanged', () => {
    const balanced: HeroTendencies = {
      heroFoldPost: 5,
      heroFaceBetPost: 20,
      heroFoldPre: 18,
      heroFaceRaisePre: 20,
      heroBetRaisePost: 7,
      heroActPost: 20,
      handsTracked: 20,
    };
    const result = adaptProfileToHero(BOTS.solid.profile, balanced, { heroInPot: true });
    expect(result.adaptationTag).toBe('No clear pattern');
    expect(result.effective).toEqual(BOTS.solid.profile);
    expect(result.explanation).not.toBeNull();
    expect(result.explanation).not.toMatch(JARGON_PATTERN);
  });

  it('does not act on a handful of hands that only look unusual', () => {
    const fewHands: HeroTendencies = {
      heroFoldPost: 0,
      heroFaceBetPost: 5,
      heroFoldPre: 2,
      heroFaceRaisePre: 3,
      heroBetRaisePost: 1,
      heroActPost: 5,
      handsTracked: 6,
    };
    const result = adaptProfileToHero(BOTS.station.profile, fewHands, { heroInPot: true });
    expect(result.adaptationTag).toBe('No clear pattern');
    expect(result.effective).toEqual(BOTS.station.profile);
  });

  it('uses a different tag for every read', () => {
    const tags = new Set<string>();
    const reads: HeroTendencies[] = [
      { heroFoldPost: 30, heroFaceBetPost: 40, heroFoldPre: 36, heroFaceRaisePre: 40, heroBetRaisePost: 13, heroActPost: 40, handsTracked: 40 },
      { heroFoldPost: 0, heroFaceBetPost: 60, heroFoldPre: 36, heroFaceRaisePre: 40, heroBetRaisePost: 13, heroActPost: 40, handsTracked: 60 },
      { heroFoldPost: 8, heroFaceBetPost: 40, heroFoldPre: 200, heroFaceRaisePre: 200, heroBetRaisePost: 13, heroActPost: 40, handsTracked: 200 },
      { heroFoldPost: 8, heroFaceBetPost: 40, heroFoldPre: 20, heroFaceRaisePre: 40, heroBetRaisePost: 13, heroActPost: 40, handsTracked: 40 },
      { heroFoldPost: 8, heroFaceBetPost: 40, heroFoldPre: 36, heroFaceRaisePre: 40, heroBetRaisePost: 35, heroActPost: 40, handsTracked: 40 },
      { heroFoldPost: 8, heroFaceBetPost: 40, heroFoldPre: 36, heroFaceRaisePre: 40, heroBetRaisePost: 1, heroActPost: 40, handsTracked: 40 },
    ];
    for (const read of reads) {
      const summary = summarizeAdaptation(read, true);
      expect(summary.explanation).not.toMatch(JARGON_PATTERN);
      if (summary.tag !== null) tags.add(summary.tag);
    }
    expect(tags.size).toBe(6);
  });

  it('falls back to unmodified baseline strategy when Hero has already folded out of the pot', () => {
    const overCalling: HeroTendencies = {
      heroFoldPost: 1,
      heroFaceBetPost: 20,
      heroFoldPre: 4,
      heroFaceRaisePre: 20,
      heroBetRaisePost: 3,
      heroActPost: 20,
      handsTracked: 20,
    };
    const result = adaptProfileToHero(BOTS.solid.profile, overCalling, { heroInPot: false });
    expect(result.effective).toEqual(BOTS.solid.profile);
  });

  it('tracks Hero preflop and postflop tendencies across recorded hands', () => {
    let tendencies = createHeroTendencies();

    // Hand 1: Hero (seat 0) faces a preflop raise and folds.
    const h1 = table([1000, 1000], { deck: stackedDeck(['7c 2d', 'Ah Ad'], 'Ks 9h 4d 2s 8c') });
    play(h1, [call, raiseTo(40), fold]);
    tendencies = updateHeroTendencies(tendencies, recordHand(h1, 0, 'h1', 1));
    expect(tendencies.handsTracked).toBe(1);
    expect(tendencies.heroFaceRaisePre).toBe(1);
    expect(tendencies.heroFoldPre).toBe(1);

    // Hand 2: Hero bets postflop, villain folds.
    const h2 = table([1000, 1000], { deck: stackedDeck(['Ah Kd', '7c 2d'], 'As 9h 4d 2s 8c') });
    play(h2, [call, check, check, raiseTo(20), fold]);
    tendencies = updateHeroTendencies(tendencies, recordHand(h2, 0, 'h2', 2));
    expect(tendencies.handsTracked).toBe(2);
    expect(tendencies.heroActPost).toBe(1);
    expect(tendencies.heroBetRaisePost).toBe(1);

    // Hand 3: Hero faces a postflop bet and folds.
    const h3 = table([1000, 1000], { deck: stackedDeck(['7c 2d', 'Ah Kd'], 'As 9h 4d 2s 8c') });
    play(h3, [call, check, raiseTo(20), fold]);
    tendencies = updateHeroTendencies(tendencies, recordHand(h3, 0, 'h3', 3));
    expect(tendencies.handsTracked).toBe(3);
    expect(tendencies.heroFaceBetPost).toBe(1);
    expect(tendencies.heroFoldPost).toBe(1);

    const offSummary = summarizeAdaptation(tendencies, false);
    expect(offSummary.enabled).toBe(false);
    expect(offSummary.tag).toBeNull();
    expect(offSummary.handsTracked).toBe(3);
  });

  it('builds a Bot via createStyleAgent that executes legal actions', () => {
    const bot = createStyleAgent(BOTS.maniac.profile);
    const hand = table([1000, 1000], { deck: stackedDeck(['Ah Kd', 'Qh Qd'], 'As 7c 2d 3s 9h') });
    const move = decide(bot, hand.view(), createRng(4));
    expect(() => {
      hand.act(move);
    }).not.toThrow();
  });
});
