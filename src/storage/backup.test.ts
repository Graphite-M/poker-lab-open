import { describe, expect, it } from 'vitest';
import { parsePokerStars } from '../analysis/pokerstars';
import { emptyProgress, recordAnswer } from '../trainer/progress';
import { createBackup, parseBackup } from './backup';

const HAND = `PokerStars Hand #212345678950:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:50:00 ET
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
Total pot $0.25 | Rake $0
`;

const hands = parsePokerStars(HAND).records;
const progress = recordAnswer(recordAnswer(emptyProgress(), 'solver', 'turn:bet', true), 'preflop', 'unopened:late', false);
const SAVED_AT = new Date(Date.UTC(2026, 10, 23, 18, 0, 0));

/** What a browser would read back from the saved file. */
const reread = (backup: unknown): unknown => JSON.parse(JSON.stringify(backup)) as unknown;

describe('a backup', () => {
  it('brings back the hands and the trainer progress it was made from', () => {
    const restored = parseBackup(reread(createBackup(hands, progress, SAVED_AT)));
    expect(restored).toEqual({ hands, skippedRows: 0, progress });
  });

  it('says when it was saved', () => {
    expect(createBackup(hands, progress, SAVED_AT).savedAt).toBe('2026-11-23T18:00:00.000Z');
  });

  it('can hold progress without any hands', () => {
    expect(parseBackup(reread(createBackup([], progress, SAVED_AT)))).toEqual({ hands: [], skippedRows: 0, progress });
  });

  it('is still read in the older form, a bare list of hands, which had no progress', () => {
    expect(parseBackup(reread(hands))).toEqual({ hands, skippedRows: 0, progress: null });
  });

  it('counts rows that are not hands instead of restoring them', () => {
    const damaged = { ...createBackup(hands, progress, SAVED_AT), hands: [...hands, { id: 'not a hand' }] };
    expect(parseBackup(reread(damaged))).toMatchObject({ hands, skippedRows: 1 });
  });

  it('does not replace progress with nothing when the file has none it can read', () => {
    const { trainerProgress, ...withoutProgress } = createBackup(hands, progress, SAVED_AT);
    expect(trainerProgress).toEqual(progress);
    expect(parseBackup(reread(withoutProgress))?.progress).toBeNull();
    expect(parseBackup(reread({ ...withoutProgress, trainerProgress: 'lost' }))?.progress).toBeNull();
  });

  it.each([
    { name: 'an object that is not a backup of the lab', value: { hands: [] } },
    { name: 'a backup from a version it does not know', value: { app: 'poker-lab', version: 99, hands: [] } },
    { name: 'a backup whose hands are not a list', value: { app: 'poker-lab', version: 2, hands: 'none' } },
    { name: 'plain text', value: 'hands' },
    { name: 'nothing', value: null },
  ])('is not read from $name', ({ value }) => {
    expect(parseBackup(value)).toBeNull();
  });
});
