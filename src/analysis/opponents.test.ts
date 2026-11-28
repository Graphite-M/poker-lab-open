import { describe, expect, it } from 'vitest';
import { createRng, parseCard } from '../core/cards';
import { createStyleAgent } from '../game/adaptive';
import { BOTS, decide } from '../game/bots';
import { Hand } from '../game/engine';
import { isHandRecord, recordHand, type HandRecord } from '../game/record';
import { call, check, play, raiseTo, stackedDeck, table } from '../game/testSupport';
import {
  MIN_CHANCES_SHOWN,
  SAMPLE_POKERSTARS_PACKS,
  chenQuantile,
  cloneOpponentsFromImported,
  cloneOpponentsFromPokerStars,
  cloneOpponentsFromRecords,
  createBehaviorCounts,
  readSummaryOf,
  styleLabelOf,
  synthesizeOpponentProfile,
} from './opponents';
import { skippedSentence } from '../text/en';
import { syntheticDemoHistory } from './demoHistory';
import { readHandFile } from './importHands';
import { parsePokerStars } from './pokerstars';

const JARGON_PATTERN = /\b(VPIP|PFR|BB|Nit|Station|3-bet|C-bet|EV|equity|GTO|Nash)\b/i;

describe('SAMPLE_POKERSTARS_PACKS', () => {
  it('provides two multi-hand packs that parse with zero skipped hands and valid HandRecords', () => {
    expect(SAMPLE_POKERSTARS_PACKS).toHaveLength(2);
    for (const pack of SAMPLE_POKERSTARS_PACKS) {
      const parsed = parsePokerStars(pack.text);
      expect(parsed.skipped).toEqual([]);
      expect(parsed.records.length).toBeGreaterThanOrEqual(16);
      expect(parsed.records.every(isHandRecord)).toBe(true);
    }
  });

  it('clones distinct Aggressive, Loose Caller, and Cautious profiles from Pack 1', () => {
    const pack1 = SAMPLE_POKERSTARS_PACKS[0];
    if (pack1 === undefined) throw new Error('Expected pack 1');
    const { profiles, skippedCount } = cloneOpponentsFromPokerStars(pack1.text, {
      source: 'sample_pack',
      createdAt: 1000,
    });
    expect(skippedCount).toBe(0);
    expect(profiles.some((p) => p.name === 'Hero')).toBe(false);

    const byName = new Map(profiles.map((p) => [p.name, p]));
    const viktor = byName.get('VegasViktor');
    const carl = byName.get('CallMeCarl');
    const tara = byName.get('TightTara');

    expect(viktor).toBeDefined();
    expect(carl).toBeDefined();
    expect(tara).toBeDefined();

    expect(['Aggressive', 'Pressure Player']).toContain(viktor?.styleLabel);
    expect(carl?.styleLabel).toBe('Loose Caller');
    expect(tara?.styleLabel).toBe('Cautious');

    // Distinct StyleProfile thresholds across archetypes
    expect(viktor?.profile.bluff).toBeGreaterThan(carl?.profile.bluff ?? 1);
    expect(viktor?.profile.valueThreshold).toBeLessThan(carl?.profile.valueThreshold ?? 0);
    expect(carl?.profile.callMargin).toBeLessThan(tara?.profile.callMargin ?? -1);
    expect(tara?.profile.enter.early).toBeGreaterThan(carl?.profile.enter.early ?? 20);
    expect(viktor?.profile.betSize).toBeGreaterThan(carl?.profile.betSize ?? 1);

    // Accurate stats & plain-English scouting copy with zero jargon
    expect(viktor?.stats.postFlopBetPct).toBeGreaterThan(60);
    expect(carl?.stats.callDownPct).toBeGreaterThan(60);
    expect(tara?.stats.handsPlayedPct).toBeLessThanOrEqual(20);
    for (const profile of profiles) {
      expect(profile.readSummary).not.toMatch(JARGON_PATTERN);
      expect(profile.styleLabel).not.toMatch(JARGON_PATTERN);
    }
  });

  it('clones playable profiles from Pack 2 that execute legal moves in the table engine', () => {
    const pack2 = SAMPLE_POKERSTARS_PACKS[1];
    if (pack2 === undefined) throw new Error('Expected pack 2');
    const { profiles, skippedCount } = cloneOpponentsFromPokerStars(pack2.text, { source: 'sample_pack' });
    expect(skippedCount).toBe(0);
    expect(profiles.length).toBeGreaterThanOrEqual(4);

    const rng = createRng(99);
    const bots = [BOTS.schema, ...profiles.slice(0, 5).map((p) => createStyleAgent(p.profile))];
    const hand = new Hand({
      seats: [
        { name: 'You', stack: 1000 },
        ...profiles.slice(0, 5).map((p) => ({ name: p.name, stack: 1000 })),
      ],
      button: 0,
      smallBlind: 5,
      bigBlind: 10,
      rng,
    });
    let guard = 0;
    while (!hand.finished) {
      const view = hand.view();
      const bot = bots[view.seat] ?? BOTS.solid;
      hand.act(decide(bot, view, rng));
      guard += 1;
      if (guard > 300) throw new Error('Hand did not finish');
    }
    expect(hand.seats.reduce((sum, s) => sum + s.stack, 0)).toBe(6000);
  });
});

describe('Beta-Binomial posterior smoothing and Chen quantiles', () => {
  it('maps Chen quantiles monotonically from tight to loose shares', () => {
    expect(chenQuantile(0.021)).toBe(12);
    expect(chenQuantile(0.107)).toBe(8);
    expect(chenQuantile(0.178)).toBe(7);
    expect(chenQuantile(0.255)).toBe(6);
    expect(chenQuantile(0.5)).toBeLessThan(chenQuantile(0.1));
  });

  it('centers at balanced BOTS.solid baseline when zero hands are observed', () => {
    const zero = createBehaviorCounts('EmptyPlayer');
    const cloned = synthesizeOpponentProfile(zero);
    expect(cloned.profile.enter).toEqual(BOTS.solid.profile.enter);
    expect(cloned.profile.callRaise).toBe(BOTS.solid.profile.callRaise);
    expect(cloned.profile.reraise).toBe(BOTS.solid.profile.reraise);
    expect(cloned.profile.valueThreshold).toBeCloseTo(BOTS.solid.profile.valueThreshold);
    expect(cloned.profile.bluff).toBeCloseTo(BOTS.solid.profile.bluff);
    expect(cloned.profile.callMargin).toBeCloseTo(BOTS.solid.profile.callMargin);
    expect(cloned.profile.betSize).toBeCloseTo(BOTS.solid.profile.betSize);
  });

  it('applies gentle smoothing at n=5 and faithful cloning at n=100', () => {
    const smallSample = createBehaviorCounts('SmallLoose');
    smallSample.handsObserved = 5;
    smallSample.handsWithVpip = 5;
    smallSample.openOpp = { early: 5, middle: 5, late: 5 };
    smallSample.openEnter = { early: 5, middle: 5, late: 5 };
    smallSample.postCheckedToOpp = 5;
    smallSample.postBetWhenCheckedTo = 5;

    const largeSample = createBehaviorCounts('LargeLoose');
    largeSample.handsObserved = 100;
    largeSample.handsWithVpip = 90;
    largeSample.openOpp = { early: 100, middle: 100, late: 100 };
    largeSample.openEnter = { early: 90, middle: 90, late: 90 };
    largeSample.postCheckedToOpp = 100;
    largeSample.postBetWhenCheckedTo = 90;

    const gentle = synthesizeOpponentProfile(smallSample);
    const faithful = synthesizeOpponentProfile(largeSample);

    // n=5 stays nudged away from the extreme floor (threshold > faithful, bluff < faithful)
    expect(gentle.profile.enter.early).toBeLessThan(BOTS.solid.profile.enter.early);
    expect(gentle.profile.enter.early).toBeGreaterThan(faithful.profile.enter.early);
    expect(gentle.profile.bluff).toBeGreaterThan(BOTS.solid.profile.bluff);
    expect(gentle.profile.bluff).toBeLessThan(faithful.profile.bluff);
    expect(faithful.profile.enter.late).toBeLessThanOrEqual(2);
    expect(faithful.profile.valueThreshold).toBeLessThanOrEqual(0.58);
  });

  it('blends revealed showdown bluffs into the post-flop bluff rate', () => {
    const makeShowdownHand = (id: string, villainHole: string): HandRecord => {
      const hand = table([1000, 1000], {
        deck: stackedDeck(['Ah Ad', villainHole], 'Ks Qc 4d 2h 7s'),
      });
      // Seat 0 = button/sb (Hero), Seat 1 = bb (Villain) bets the flop and goes to showdown
      play(hand, [call, check, raiseTo(20), call, check, check, check, check]);
      return recordHand(hand, 0, id, 1);
    };

    const bluffHands = [1, 2, 3, 4].map((i) => makeShowdownHand(`b-${String(i)}`, '9h 8h'));
    const valueHands = [1, 2, 3, 4].map((i) => makeShowdownHand(`v-${String(i)}`, 'Kd Qd'));

    const bluffVillain = cloneOpponentsFromRecords(bluffHands)[0];
    const valueVillain = cloneOpponentsFromRecords(valueHands)[0];

    expect(bluffVillain).toBeDefined();
    expect(valueVillain).toBeDefined();
    expect(bluffVillain?.profile.bluff).toBeGreaterThan(valueVillain?.profile.bluff ?? 1);
  });

  it('can include Hero when excludeHero is false', () => {
    const pack1 = SAMPLE_POKERSTARS_PACKS[0];
    if (pack1 === undefined) throw new Error('Expected pack 1');
    const { profiles } = cloneOpponentsFromPokerStars(pack1.text, { excludeHero: false });
    expect(profiles.some((p) => p.name === 'Hero')).toBe(true);
    expect(parseCard('Ah')).toBeGreaterThanOrEqual(0);
  });
});

describe('shares never observed', () => {
  const quinn = cloneOpponentsFromPokerStars(SAMPLE_POKERSTARS_PACKS[0]?.text ?? '', { source: 'sample_pack', createdAt: 0 }).profiles.find(
    (profile) => profile.name === 'QuietQuinn',
  );

  it('are null, not 0%, when the player never had the chance', () => {
    expect(quinn?.stats.chances?.callDown).toBe(0);
    expect(quinn?.stats.callDownPct).toBeNull();
  });

  it('keep their sample size next to every observed share', () => {
    expect(quinn?.stats.chances?.handsPlayed).toBe(20);
    expect(quinn?.stats.handsPlayedPct).toBe(10);
    expect(quinn?.readSummary).not.toMatch(/premium|trap|thin|lighter/i);
  });
});

describe('honest twins from few hands and broken histories', () => {
  const pack = SAMPLE_POKERSTARS_PACKS[0]?.text ?? '';

  it('names no style and quotes no share from three hands', () => {
    const records = parsePokerStars(pack).records.slice(0, 3);
    const twins = cloneOpponentsFromRecords(records, { source: 'sample_pack', createdAt: 0 });
    expect(twins.length).toBeGreaterThan(0);
    for (const twin of twins) {
      expect(twin.handsObserved).toBeLessThanOrEqual(3);
      expect(styleLabelOf(twin)).toBe('Too few hands');
      expect(readSummaryOf(twin)).toMatch(/^Only [1-3] hands? seen: too few to read a style yet\.$/u);
      expect(readSummaryOf(twin)).not.toContain('%');
    }
  });

  it('rebuilds the sentence of a twin saved earlier, so it no longer says "Plays only 0% of hands" after three hands', () => {
    const records = parsePokerStars(pack).records.slice(0, 3);
    const [twin] = cloneOpponentsFromRecords(records, { source: 'sample_pack', createdAt: 0 });
    expect(twin).toBeDefined();
    if (twin === undefined) return;
    const savedEarlier = { ...twin, styleLabel: 'Cautious', readSummary: 'Plays only 0% of hands, mostly strong ones.' };
    expect(readSummaryOf(savedEarlier)).not.toContain('0%');
  });

  it('quotes only the shares with enough chances once there are enough hands', () => {
    for (const twin of cloneOpponentsFromPokerStars(pack, { source: 'sample_pack' }).profiles) {
      const summary = readSummaryOf(twin);
      const chances = twin.stats.chances;
      if (chances !== undefined && chances.callDown < MIN_CHANCES_SHOWN) expect(summary).not.toContain('of bets after the flop');
      if (chances !== undefined && chances.postFlopBet < MIN_CHANCES_SHOWN) expect(summary).not.toMatch(/bets \d+% of the time/u);
    }
  });

  it('says why hands were skipped when their chips do not add up', () => {
    const firstHand = pack.slice(0, pack.indexOf('Synthetic Demo Hand #', 10));
    const tampered = firstHand.replace('Rake 0', 'Rake 40');
    const result = cloneOpponentsFromPokerStars(tampered, { source: 'pokerstars' });
    expect(result.profiles).toEqual([]);
    expect(result.skipped).toEqual({ chipsMismatch: 1 });
    expect(skippedSentence(result.skipped)).toBe('1 hand skipped: the chips paid in and won do not add up.');
  });
});

describe('Style Twins from the imported hands in Stats', () => {
  it('keeps players from the synthetic demo hands marked as demo twins, and real players as real', () => {
    const demo = readHandFile(syntheticDemoHistory()).records;
    const real = parsePokerStars(SAMPLE_POKERSTARS_PACKS[0]?.text.replaceAll('Synthetic Demo Hand #', 'PokerStars Hand #') ?? '').records;
    const twins = cloneOpponentsFromImported([...demo, ...real], 0);
    const demoNames = new Set(['RiverRita', 'LooseLou', 'TightTom', 'SteadyStella', 'QuickQuincy']);
    expect(twins.some((twin) => demoNames.has(twin.name))).toBe(true);
    for (const twin of twins) {
      expect(twin.source, twin.name).toBe(demoNames.has(twin.name) ? 'sample_pack' : 'pokerstars');
    }
  });
});
