import { describe, expect, it } from 'vitest';
import { formatCard } from '../core/cards';
import type { HandRecord } from '../game/record';
import { analyze } from './analyze';
import { parsePokerStars } from './pokerstars';

const CASH_HERO_RERAISES = `PokerStars Hand #212345678901:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:31:05 ET
Table 'Alpha II' 6-max Seat #3 is the button
Seat 1: Hero ($10.20 in chips)
Seat 2: Fish Two ($9.80 in chips)
Seat 3: Button Joe ($12.00 in chips)
Seat 4: SB Sam ($8.00 in chips)
Seat 5: BB Bea ($10.00 in chips)
Seat 6: Ulf: the Wolf ($20.00 in chips)
SB Sam: posts small blind $0.05
BB Bea: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [Ah Kd]
Ulf: the Wolf: raises $0.20 to $0.30
Hero: raises $0.60 to $0.90
Fish Two: folds
Button Joe: folds
SB Sam: folds
BB Bea: folds
Ulf: the Wolf: calls $0.60
*** FLOP *** [As 7c 2d]
Ulf: the Wolf: checks
Hero: bets $1.20
Ulf: the Wolf: folds
Uncalled bet ($1.20) returned to Hero
Hero collected $1.90 from pot
Hero: doesn't show hand
*** SUMMARY ***
Total pot $1.95 | Rake $0.05
Board [As 7c 2d]
Seat 1: Hero collected ($1.90)
`;

const CASH_SHOWDOWN_LOSS = `PokerStars Hand #212345678903:  Hold'em No Limit (€0.05/€0.10 EUR) - 2023/01/15 20:45:30 ET
Table 'Beta' 6-max Seat #5 is the button
Seat 2: Hero (€10.00 in chips)
Seat 5: Rival (€10.00 in chips)
Seat 7: Small Guy (€10.00 in chips)
Small Guy: posts small blind €0.05
Hero: posts big blind €0.10
*** HOLE CARDS ***
Dealt to Hero [Jh Tc]
Rival: raises €0.20 to €0.30
Small Guy: folds
Hero: calls €0.20
*** FLOP *** [Qs Jd 4c]
Hero: checks
Rival: bets €0.40
Hero: calls €0.40
*** TURN *** [Qs Jd 4c] [9h]
Hero: checks
Rival: checks
*** RIVER *** [Qs Jd 4c 9h] [2s]
Hero: checks
Rival: bets €1.00
Hero: calls €1.00
*** SHOW DOWN ***
Hero: shows [Jh Tc] (a pair of Jacks)
Rival: shows [Qh Kc] (a pair of Queens)
Rival collected €3.30 from pot
*** SUMMARY ***
Total pot €3.45 | Rake €0.15
`;

const TOURNAMENT_WITH_ANTES = `PokerStars Hand #212345678902: Tournament #3456789012, $5+$0.50 USD Hold'em No Limit - Level IV (25/50) - 2023/01/15 21:02:11 ET
Table '3456789012 1' 9-max Seat #1 is the button
Seat 1: Anna (1500 in chips)
Seat 2: Bob (1,500 in chips)
Seat 4: Hero (1500 in chips)
Anna: posts the ante 5
Bob: posts the ante 5
Hero: posts the ante 5
Bob: posts small blind 25
Hero: posts big blind 50
*** HOLE CARDS ***
Dealt to Hero [Qc Qh]
Anna: raises 100 to 150
Bob: folds
Hero: calls 100
*** FLOP *** [2h 9s 3d]
Hero: checks
Anna: bets 200
Hero: folds
Uncalled bet (200) returned to Anna
Anna collected 340 from pot
*** SUMMARY ***
`;

const HERO_FOLDS_BIG_BLIND = `PokerStars Hand #212345678904:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:50:00 ET
Table 'Gamma' 6-max Seat #1 is the button
Seat 1: Alpha ($10.00 in chips)
Seat 2: Small Blind ($10.00 in chips)
Seat 3: Hero ($10.00 in chips)
Small Blind: posts small blind $0.05
Hero: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [7d 2c]
Alpha: raises $0.20 to $0.30
Small Blind: folds
Hero: folds
Uncalled bet ($0.20) returned to Alpha
Alpha collected $0.25 from pot
*** SUMMARY ***
`;

const SITTING_OUT = `PokerStars Hand #212345678905:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:55:00 ET
Table 'Delta' 4-max Seat #4 is the button
Seat 1: Hero ($10.00 in chips)
Seat 2: Ghost ($10.00 in chips) is sitting out
Seat 3: Tom ($10.00 in chips)
Seat 4: Zed ($10.00 in chips)
Hero: posts small blind $0.05
Tom: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [9s 9d]
Zed: folds
Hero: folds
Uncalled bet ($0.05) returned to Tom
Tom collected $0.10 from pot
*** SUMMARY ***
`;

const OMAHA_HAND = `PokerStars Hand #212345678906:  Omaha Pot Limit ($0.05/$0.10 USD) - 2023/01/15 21:00:00 ET
Table 'Omaha' 6-max Seat #1 is the button
Seat 1: Hero ($10.00 in chips)
Seat 2: Other ($10.00 in chips)
*** HOLE CARDS ***
Dealt to Hero [Ah Kd Qc Js]
`;

function onlyRecord(text: string): HandRecord {
  const result = parsePokerStars(text);
  expect(result.skipped).toEqual([]);
  const [record] = result.records;
  if (record === undefined || result.records.length !== 1) throw new Error('expected exactly one record');
  return record;
}

const cardTexts = (record: HandRecord): string[] => record.board.map(formatCard);

describe('parsePokerStars', () => {
  it('reads a cash hand where the hero reraises and wins uncalled', () => {
    const record = onlyRecord(CASH_HERO_RERAISES);
    expect(record.id).toBe('ps-212345678901');
    expect(record.source).toBe('import');
    expect(record.playedAt).toBe(Date.UTC(2023, 0, 15, 20, 31, 5));
    expect([record.smallBlind, record.bigBlind]).toEqual([5, 10]);
    expect(record.seats).toHaveLength(6);
    expect(record.heroSeat).toBe(0);
    expect(record.heroCards.map(formatCard)).toEqual(['Ah', 'Kd']);
    expect(record.seats.map((seat) => seat.position)).toEqual(['middle', 'late', 'late', 'sb', 'bb', 'early']);
    expect(record.seats[0]?.startStack).toBe(1020);
    expect(record.seats[5]?.name).toBe('Ulf: the Wolf');
    expect(record.actions.filter((action) => action.seat === 0 && action.type === 'raise')).toEqual([
      { street: 'preflop', seat: 0, type: 'raise', amount: 90, to: 90 },
    ]);
    expect(record.actions.find((action) => action.seat === 5 && action.type === 'raise')).toEqual({
      street: 'preflop',
      seat: 5,
      type: 'raise',
      amount: 30,
      to: 30,
    });
    expect(record.actions.find((action) => action.street === 'flop' && action.type === 'bet')).toEqual({
      street: 'flop',
      seat: 0,
      type: 'bet',
      amount: 120,
      to: 120,
    });
    expect(cardTexts(record)).toEqual(['As', '7c', '2d']);
    expect(record.heroNet).toBe(100);
    expect(record.wentToShowdown).toBe(false);
  });

  it('reads a showdown the hero loses', () => {
    const record = onlyRecord(CASH_SHOWDOWN_LOSS);
    expect([record.smallBlind, record.bigBlind]).toEqual([5, 10]);
    expect(record.seats.map((seat) => seat.position)).toEqual(['bb', 'late', 'sb']);
    expect(cardTexts(record)).toEqual(['Qs', 'Jd', '4c', '9h', '2s']);
    expect(record.heroNet).toBe(-170);
    expect(record.wentToShowdown).toBe(true);
  });

  it('accepts all-in suffixes on calls', () => {
    const allIn = CASH_SHOWDOWN_LOSS.replace('Hero: calls €0.20', 'Hero: calls €0.20 and is all-in');
    expect(onlyRecord(allIn).actions).toEqual(onlyRecord(CASH_SHOWDOWN_LOSS).actions);
  });

  it('reads a tournament hand in whole chips with antes outside the street commitment', () => {
    const record = onlyRecord(TOURNAMENT_WITH_ANTES);
    expect(record.id).toBe('ps-212345678902');
    expect(record.playedAt).toBe(Date.UTC(2023, 0, 15, 21, 2, 11));
    expect([record.smallBlind, record.bigBlind]).toEqual([25, 50]);
    expect(record.seats.map((seat) => seat.startStack)).toEqual([1500, 1500, 1500]);
    expect(record.heroSeat).toBe(2);
    expect(record.actions.slice(0, 5)).toEqual([
      { street: 'preflop', seat: 0, type: 'post', amount: 5, to: 0 },
      { street: 'preflop', seat: 1, type: 'post', amount: 5, to: 0 },
      { street: 'preflop', seat: 2, type: 'post', amount: 5, to: 0 },
      { street: 'preflop', seat: 1, type: 'post', amount: 25, to: 25 },
      { street: 'preflop', seat: 2, type: 'post', amount: 50, to: 50 },
    ]);
    expect(record.actions[5]).toEqual({ street: 'preflop', seat: 0, type: 'raise', amount: 150, to: 150 });
    expect(record.actions[7]).toEqual({ street: 'preflop', seat: 2, type: 'call', amount: 100, to: 150 });
    expect(record.heroNet).toBe(-155);
  });

  it('loses the big blind when the hero folds before the flop', () => {
    const record = onlyRecord(HERO_FOLDS_BIG_BLIND);
    expect(record.heroSeat).toBe(2);
    expect(record.seats[2]?.position).toBe('bb');
    expect(record.board).toEqual([]);
    expect(record.heroNet).toBe(-10);
    expect(record.wentToShowdown).toBe(false);
  });

  it('leaves out a seat that is sitting out', () => {
    const record = onlyRecord(SITTING_OUT);
    expect(record.seats.map((seat) => seat.name)).toEqual(['Hero', 'Tom', 'Zed']);
    expect(record.seats.map((seat) => seat.position)).toEqual(['sb', 'bb', 'late']);
    expect(record.heroSeat).toBe(0);
    expect(record.actions.map((action) => action.seat)).toEqual([0, 1, 2, 0]);
    expect(record.heroNet).toBe(-5);
  });

  it('returns two records and skips an Omaha hand between them', () => {
    const result = parsePokerStars(`${CASH_HERO_RERAISES}\n${OMAHA_HAND}\n${HERO_FOLDS_BIG_BLIND}`);
    expect(result.records.map((record) => record.id)).toEqual(['ps-212345678901', 'ps-212345678904']);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]?.reason).toBe('notHoldem');
    expect(result.skipped[0]?.excerpt.startsWith('PokerStars Hand #212345678906')).toBe(true);
  });

  it('skips a hand without hole cards for the hero', () => {
    const result = parsePokerStars(HERO_FOLDS_BIG_BLIND.replace(/^Dealt to .*\n/m, ''));
    expect(result.records).toEqual([]);
    expect(result.skipped.map((skipped) => skipped.reason)).toEqual(['noHeroCards']);
  });

  it('skips a hand whose button seat is empty and one with a single player', () => {
    const noButton = HERO_FOLDS_BIG_BLIND.replace('Seat #1 is the button', 'Seat #5 is the button');
    expect(parsePokerStars(noButton).skipped.map((skipped) => skipped.reason)).toEqual(['emptyButton']);
    const alone = OMAHA_HAND.replace('Omaha Pot Limit', "Hold'em No Limit").replace(/^Seat 2: .*\n/m, '');
    expect(parsePokerStars(alone).skipped.map((skipped) => skipped.reason)).toEqual(['tooFewPlayers']);
  });

  it('never throws on junk input', () => {
    expect(parsePokerStars('')).toEqual({ records: [], skipped: [] });
    expect(parsePokerStars('hello')).toEqual({ records: [], skipped: [] });
    expect(parsePokerStars('\u0000\u0001 junk �\n\n')).toEqual({ records: [], skipped: [] });
    const headerOnly = parsePokerStars('PokerStars Hand #1:');
    expect(headerOnly.records).toEqual([]);
    expect(headerOnly.skipped).toHaveLength(1);
    const halfHand = parsePokerStars(CASH_HERO_RERAISES.slice(0, 300));
    expect(halfHand.records).toEqual([]);
    expect(halfHand.skipped).toHaveLength(1);
  });

  it('gives the same result for Windows line endings', () => {
    const unix = parsePokerStars(`${CASH_HERO_RERAISES}\n${TOURNAMENT_WITH_ANTES}`);
    const windows = parsePokerStars(`${CASH_HERO_RERAISES}\n${TOURNAMENT_WITH_ANTES}`.replace(/\n/g, '\r\n'));
    expect(unix.records).toHaveLength(2);
    expect(windows).toEqual(unix);
  });
});

describe('imported hands in the analyser', () => {
  it('are judged against the schemas like sparring hands', () => {
    const result = analyze(parsePokerStars(CASH_HERO_RERAISES).records);
    expect(result).toMatchObject({ hands: 1, decisions: 2, schemaAccuracy: 1, vpip: 1, pfr: 1 });
    expect(result.netBb).toBeCloseTo(10);
    expect(result.byPosition[0]?.position).toBe('middle');
  });

  it('report a leak the same way', () => {
    const result = analyze(parsePokerStars(CASH_SHOWDOWN_LOSS).records);
    expect(result.leaks.map((leak) => leak.id)).toContain('looseCall');
    expect(result.netBb).toBeCloseTo(-17);
  });
});

describe('tournament seat lines', () => {
  const BOUNTY = `PokerStars Hand #212345678950: Tournament #3456789099, $4.50+$4.50+$1 USD Hold'em No Limit - Level II (15/30) - 2023/02/01 19:00:00 ET
Table '3456789099 7' 9-max Seat #1 is the button
Seat 1: Anna (1500 in chips, $4.50 bounty)
Seat 2: Bob (1,480 in chips, $4.50 bounty)
Seat 3: Hero (1520 in chips, $9 bounty)
Seat 5: Late Guy (1500 in chips, $4.50 bounty) out of hand (moved from another table into small blind)
Bob: posts small blind 15
Hero: posts big blind 30
*** HOLE CARDS ***
Dealt to Hero [Ah Ad]
Anna: raises 60 to 90
Bob: folds
Hero: raises 180 to 270
Anna: folds
Uncalled bet (180) returned to Hero
Hero collected 195 from pot
*** SUMMARY ***
`;

  it('reads stacks from seat lines that also list a bounty', () => {
    const { records, skipped } = parsePokerStars(BOUNTY);
    expect(skipped).toEqual([]);
    expect(records[0]?.seats.map((seat) => seat.startStack)).toEqual([1500, 1480, 1520]);
    expect(records[0]?.heroNet).toBe(105);
  });

  it('leaves out a player who is out of the hand, so positions stay right', () => {
    const [record] = parsePokerStars(BOUNTY).records;
    expect(record?.seats.map((seat) => seat.name)).toEqual(['Anna', 'Bob', 'Hero']);
    expect(record?.seats.map((seat) => seat.position)).toEqual(['late', 'sb', 'bb']);
  });
});

describe('cards shown at showdown', () => {
  it('are kept by seat, with null for players who did not show', () => {
    const [record] = parsePokerStars(CASH_SHOWDOWN_LOSS).records;
    expect(record?.revealed?.map((cards) => cards?.map(formatCard) ?? null)).toEqual([['Jh', 'Tc'], ['Qh', 'Kc'], null]);
  });

  it('are all null when nobody showed', () => {
    const [record] = parsePokerStars(CASH_HERO_RERAISES).records;
    expect(record?.revealed?.every((cards) => cards === null)).toBe(true);
    expect(record?.revealed).toHaveLength(6);
  });
});

describe('results of every seat', () => {
  it('are what each player collected minus what they put in', () => {
    const [record] = parsePokerStars(CASH_SHOWDOWN_LOSS).records;
    expect(record?.nets).toEqual([-170, 160, -5]);
    expect(record?.nets?.[record.heroSeat]).toBe(record?.heroNet);
  });

  it('count a returned uncalled bet as chips taken back', () => {
    const [record] = parsePokerStars(CASH_HERO_RERAISES).records;
    expect(record?.nets?.[record.heroSeat]).toBe(100);
    expect(record?.nets?.filter((net) => net < 0)).toEqual([-5, -10, -90]);
  });
});

// The cases below follow hands exported by the real client; the names and numbers are made up.

const EARLY_MORNING = CASH_HERO_RERAISES.replace('2023/01/15 20:31:05 ET', '2023/01/15 2:31:05 ET');

const ABSENT_PLAYER_POSTS = `PokerStars Hand #212345678920: Tournament #3456789099, $0.91+$0.09 USD Hold'em No Limit - Level II (15/30) - 2023/01/15 0:04:07 ET
Table '3456789099 1' 9-max Seat #3 is the button
Seat 1: Anna (2532 in chips)\u0020
Seat 2: Hero (1734 in chips)\u0020
Seat 3: Cid (3708 in chips)\u0020
Seat 4: Away Guy (1492 in chips) is sitting out
Seat 5: Eve (910 in chips)\u0020
Anna: posts the ante 4
Hero: posts the ante 4
Cid: posts the ante 4
Away Guy: posts the ante 4
Eve: posts the ante 4
Away Guy: posts small blind 15
Eve: posts big blind 30
*** HOLE CARDS ***
Dealt to Hero [Tc 9h]
Away Guy has returned
Anna: calls 30
Hero: calls 30
Cid: raises 3674 to 3704 and is all-in
Away Guy: folds\u0020
Eve: folds\u0020
Anna: folds\u0020
Hero: folds\u0020
Uncalled bet (3674) returned to Cid
Cid collected 155 from pot
*** SUMMARY ***
Total pot 155 | Rake 0\u0020
Seat 1: Anna folded before Flop
Seat 2: Hero folded before Flop
Seat 3: Cid (button) collected (155)
Seat 4: Away Guy (small blind) folded before Flop
Seat 5: Eve (big blind) folded before Flop
`;

const HOME_GAME = CASH_HERO_RERAISES.replace(
  "PokerStars Hand #212345678901:  Hold'em No Limit",
  "PokerStars Home Game Hand #212345678921: {Club #1234567}  Hold'em No Limit",
);

const POSTS_BOTH_BLINDS = `PokerStars Hand #212345678922:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:31:05 ET
Table 'Epsilon' 6-max Seat #1 is the button
Seat 1: Dealer ($10.00 in chips)
Seat 2: Small ($10.00 in chips)
Seat 3: Big ($10.00 in chips)
Seat 4: Hero ($10.00 in chips)
Small: posts small blind $0.05
Big: posts big blind $0.10
Hero: posts small & big blinds $0.15
*** HOLE CARDS ***
Dealt to Hero [Ah Ad]
Hero: raises $0.20 to $0.30
Dealer: folds
Small: folds
Big: folds
Uncalled bet ($0.20) returned to Hero
Hero collected $0.30 from pot
*** SUMMARY ***
Total pot $0.30 | Rake $0
`;

const RUN_TWICE = `PokerStars Hand #212345678923:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:31:05 ET
Table 'Zeta' 6-max Seat #1 is the button
Seat 1: Hero ($10.00 in chips)
Seat 2: Rival ($10.00 in chips)
Hero: posts small blind $0.05
Rival: posts big blind $0.10
*** HOLE CARDS ***
Dealt to Hero [Ah Ad]
Hero: raises $9.90 to $10.00 and is all-in
Rival: calls $9.90 and is all-in
*** FIRST FLOP *** [2c 7d 9h]
*** FIRST TURN *** [2c 7d 9h] [Js]
*** FIRST RIVER *** [2c 7d 9h Js] [3s]
*** SECOND FLOP *** [Kc Kd 4h]
*** SECOND TURN *** [Kc Kd 4h] [5s]
*** SECOND RIVER *** [Kc Kd 4h 5s] [6s]
*** FIRST SHOW DOWN ***
Hero: shows [Ah Ad] (a pair of Aces)
Rival: shows [Qh Qd] (a pair of Queens)
Hero collected $9.75 from pot
*** SECOND SHOW DOWN ***
Hero collected $9.75 from pot
*** SUMMARY ***
Total pot $20.00 | Rake $0.50
`;

const MUCKED_IN_SUMMARY = `PokerStars Zoom Hand #212345678924:  Hold'em No Limit ($0.02/$0.05) - 2023/01/15 21:10:13 ET
Table 'Eta' 6-max Seat #1 is the button
Seat 1: Dealer ($7.43 in chips)
Seat 2: Small ($5.22 in chips)
Seat 3: Hero ($6.68 in chips)
Seat 4: Opener ($7.16 in chips)
Small: posts small blind $0.02
Hero: posts big blind $0.05
*** HOLE CARDS ***
Dealt to Hero [4s 2s]
Opener: raises $0.10 to $0.15
Dealer: calls $0.15
Small: folds
Hero: folds
*** FLOP *** [Th Qs Qh]
Opener: checks
Dealer: checks
*** TURN *** [Th Qs Qh] [Jc]
Opener: checks
Dealer: checks
*** RIVER *** [Th Qs Qh Jc] [6s]
Opener: checks
Dealer: checks
*** SHOW DOWN ***
Opener: shows [4c 4d] (two pair, Queens and Fours)
Dealer: mucks hand
Opener collected $0.35 from pot
*** SUMMARY ***
Total pot $0.37 | Rake $0.02
Board [Th Qs Qh Jc 6s]
Seat 1: Dealer (button) mucked [3d 3c]
Seat 2: Small (small blind) folded before Flop
Seat 3: Hero (big blind) folded before Flop
Seat 4: Opener showed [4c 4d] and won ($0.35) with two pair, Queens and Fours
`;

const HERO_WINS_UNCALLED = `PokerStars Game #212345678925:  Hold'em No Limit ($0.50/$1.00 USD) - 2011/05/06 20:51:38 PT [2011/05/06 23:51:38 ET]
Table 'Theta III' 6-max Seat #4 is the button
Seat 2: Big ($122.95 in chips)
Seat 3: Hero ($202.20 in chips)
Seat 4: Dealer ($276.15 in chips)
Seat 5: Small ($110.15 in chips)
Small: posts small blind $0.50
Big: posts big blind $1
*** HOLE CARDS ***
Dealt to Hero [As Ac]
Hero: raises $2.50 to $3.50
Dealer: folds
Small: folds
Big: folds
Uncalled bet ($2.50) returned to Hero
Hero collected $2.50 from pot
Hero: doesn't show hand
*** SUMMARY ***
Total pot $2.50 | Rake $0
`;

describe('hands as the real client writes them', () => {
  it('keeps the time of a hand played before ten in the morning', () => {
    expect(onlyRecord(EARLY_MORNING).playedAt).toBe(Date.UTC(2023, 0, 15, 2, 31, 5));
  });

  it('keeps a tournament player who is away but still posts and folds', () => {
    const record = onlyRecord(ABSENT_PLAYER_POSTS);
    expect(record.seats.map((seat) => seat.name)).toEqual(['Anna', 'Hero', 'Cid', 'Away Guy', 'Eve']);
    expect(record.seats.map((seat) => seat.position)).toEqual(['middle', 'late', 'late', 'sb', 'bb']);
    expect(record.nets).toEqual([-34, -34, 121, -19, -34]);
  });

  it('reads the first hand of a file that starts with a byte order mark', () => {
    expect(parsePokerStars(`\uFEFF${CASH_HERO_RERAISES}`).records).toHaveLength(1);
  });

  it('reads a hand from a home game', () => {
    expect(onlyRecord(HOME_GAME).id).toBe('ps-212345678921');
  });

  it('counts only the big blind as a bet when a returning player posts both blinds', () => {
    const record = onlyRecord(POSTS_BOTH_BLINDS);
    // The hero paid 15 for the blinds and 20 more to raise, took 20 back and collected 30.
    expect(record.heroNet).toBe(15);
    expect(record.nets).toEqual([0, -5, -10, 15]);
  });

  it('skips a hand whose board was run twice', () => {
    expect(parsePokerStars(RUN_TWICE)).toMatchObject({ records: [], skipped: [{ reason: 'runTwice' }] });
  });

  it('skips a hand whose chips do not add up', () => {
    const tampered = CASH_HERO_RERAISES.replace('Total pot $1.95 | Rake $0.05', 'Total pot $1.95 | Rake $0.25');
    expect(parsePokerStars(tampered)).toMatchObject({ records: [], skipped: [{ reason: 'chipsMismatch' }] });
  });

  it('gives back a bet nobody called when an old history leaves that line out', () => {
    const withoutLine = HERO_WINS_UNCALLED.replace('Uncalled bet ($2.50) returned to Hero\n', '');
    expect(withoutLine).not.toBe(HERO_WINS_UNCALLED);
    for (const history of [HERO_WINS_UNCALLED, withoutLine]) {
      const record = onlyRecord(history);
      expect(record.heroNet).toBe(150);
      expect(record.nets).toEqual([-100, 150, 0, -50]);
    }
  });

  it('reads a file whose lines end with a bare carriage return', () => {
    expect(parsePokerStars(CASH_HERO_RERAISES.replaceAll('\n', '\r')).records).toHaveLength(1);
  });

  it('reads the blinds of a capped game', () => {
    const capped = CASH_HERO_RERAISES.replace('($0.05/$0.10 USD)', '($1/$2 - $40 Cap -  USD)');
    expect(onlyRecord(capped)).toMatchObject({ smallBlind: 100, bigBlind: 200 });
  });

  it('keeps the cards a player mucked, as the summary lists them', () => {
    const record = onlyRecord(MUCKED_IN_SUMMARY);
    expect(record.revealed?.map((cards) => cards?.map(formatCard) ?? null)).toEqual([['3d', '3c'], null, null, ['4c', '4d']]);
  });
});

/** The same hand in the neutral play-chip variant of the format: no room name, no currency, amounts in chips. */
const toPlayChips = (text: string, header: 'Play Chips' | 'Synthetic Demo'): string =>
  text
    .replace(/^PokerStars Hand #/u, `${header} Hand #`)
    .replace(/ USD\)/gu, ')')
    .replace(/ ET$/mu, '')
    .replace(/\$\d+\.\d{2}/gu, (amount) => String(Math.round(Number(amount.slice(1)) * 100)));

describe('the neutral play-chip variant', () => {
  it('reads a play-chip hand exactly like the same hand in the room\'s format, under its own id', () => {
    const chips = toPlayChips(CASH_HERO_RERAISES, 'Play Chips');
    expect(chips).not.toMatch(/\$|USD|PokerStars/u);
    expect(chips.split('\n')[0]).toBe("Play Chips Hand #212345678901:  Hold'em No Limit (5/10) - 2023/01/15 20:31:05");
    const room = parsePokerStars(CASH_HERO_RERAISES).records[0];
    const neutral = parsePokerStars(chips).records[0];
    expect(neutral?.id).toBe('chips-212345678901');
    expect({ ...neutral, id: room?.id }).toEqual(room);
  });

  it('gives the synthetic demo its own id prefix, so the app can label those hands', () => {
    const demo = parsePokerStars(toPlayChips(HERO_FOLDS_BIG_BLIND, 'Synthetic Demo'));
    expect(demo.skipped).toEqual([]);
    expect(demo.records[0]?.id).toBe('demo-212345678904');
  });

  it('still reads real exported histories, cash and tournament', () => {
    expect(parsePokerStars(CASH_HERO_RERAISES).records[0]?.id).toBe('ps-212345678901');
    expect(parsePokerStars(TOURNAMENT_WITH_ANTES).records[0]?.id).toBe('ps-212345678902');
  });
});
