import { describe, expect, it } from 'vitest';
import { createBackup } from '../storage/backup';
import { importNotice } from '../text/en';
import { emptyProgress, recordAnswer } from '../trainer/progress';
import { readHandFile, summarizeImport } from './importHands';

const HAND = `PokerStars Hand #212345678930:  Hold'em No Limit ($0.05/$0.10 USD) - 2023/01/15 20:50:00 ET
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

const OMAHA = HAND.replace('#212345678930', '#212345678931').replace("Hold'em No Limit", 'Omaha Pot Limit');

describe('readHandFile', () => {
  it('reads a hand history and says why hands were left out', () => {
    const result = readHandFile(`${HAND}\n\n${OMAHA}`);
    expect(result.kind).toBe('pokerstars');
    expect(result.records).toHaveLength(1);
    expect(result.skipped).toEqual({ notHoldem: 1 });
  });

  it('reads a backup saved by the lab and leaves out rows that are not hands', () => {
    const [record] = readHandFile(HAND).records;
    const result = readHandFile(JSON.stringify([record, { id: 'not a hand' }]));
    expect(result.kind).toBe('backup');
    expect(result.records).toEqual([record]);
    expect(result.skipped).toEqual({ notARecord: 1 });
  });

  it('reads a backup with trainer progress and hands it on', () => {
    const { records } = readHandFile(HAND);
    const progress = recordAnswer(emptyProgress(), 'solver', 'turn:bet', true);
    const result = readHandFile(JSON.stringify(createBackup(records, progress, new Date(0))));
    expect(result).toEqual({ kind: 'backup', records, skipped: {}, progress });
  });

  it('has no progress to hand on from a hand history', () => {
    expect(readHandFile(HAND).progress).toBeNull();
  });

  it('reads a backup that starts with a byte order mark and blank lines', () => {
    const [record] = readHandFile(HAND).records;
    expect(readHandFile(`\uFEFF\n  ${JSON.stringify([record])}`).records).toHaveLength(1);
  });

  it.each([
    { name: 'an empty file', text: '' },
    { name: 'a JSON object instead of a list', text: '{"hands": []}' },
    { name: 'a list cut short', text: '[{"id": "x"' },
    { name: 'the history of another room', text: 'Poker Hand #HD12345: Hold\'em No Limit ($0.01/$0.02)\nSeat 1: Hero ($2 in chips)\n' },
  ])('does not pass off $name as a file with hands', ({ text }) => {
    expect(readHandFile(text)).toEqual({ kind: 'unknown', records: [], skipped: {}, progress: null });
  });

  it('recognises a PokerStars history that is not in English', () => {
    const polish = 'Rozdanie PokerStars #212345678940:  Hold\'em bez limitu ($0.05/$0.10 USD) - 2023/01/15 20:50:00 ET\n';
    expect(readHandFile(polish).kind).toBe('otherLanguage');
  });
});

describe('summarizeImport', () => {
  it('adds up the files', () => {
    const summary = summarizeImport([readHandFile(`${HAND}\n\n${OMAHA}`), readHandFile(OMAHA), readHandFile('junk'), readHandFile('')]);
    expect(summary).toEqual({ imported: 1, skipped: { notHoldem: 2 }, skippedTotal: 2, unknownFiles: 2, otherLanguageFiles: 0 });
  });
});

describe('importNotice', () => {
  const noticeOf = (...texts: string[]): string => importNotice(summarizeImport(texts.map(readHandFile)));

  it('says how many hands came in and why the others did not', () => {
    expect(noticeOf(`${HAND}\n\n${OMAHA}`)).toBe("Imported hands: 1. 1 hand skipped: it is not no-limit hold'em.");
  });

  it('does not report zero hands for a file that is not a hand history', () => {
    const notice = noticeOf('{"hands": []}');
    expect(notice).toContain('Files without hands: 1');
    expect(notice).not.toContain('Imported hands');
  });

  it('points at the language setting for a history that is not in English', () => {
    expect(noticeOf("Rozdanie PokerStars #212345678940:  Hold'em bez limitu")).toContain('hand history language to English');
  });
});
