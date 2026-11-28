import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePokerStars } from './pokerstars';
import { SAMPLE_POKERSTARS_PACKS } from './samplePacks';

/** The same synthetic history that the import screen accepts. */
const DEMO_FILE = readFileSync(new URL('../../docs/synthetic-demo-hand-history.txt', import.meta.url), 'utf8');

describe('the synthetic demo data', () => {
  const texts = [{ name: 'docs/synthetic-demo-hand-history.txt', text: DEMO_FILE }, ...SAMPLE_POKERSTARS_PACKS.map((pack) => ({ name: pack.id, text: pack.text }))];

  it('shows play chips only: no currency, no room name', () => {
    for (const { name, text } of texts) {
      expect(text, name).not.toMatch(/\$|€|£|USD|EUR|PokerStars/iu);
    }
  });

  it('is read without a skipped hand, every hand labelled as the synthetic demo', () => {
    for (const { name, text } of texts) {
      const parsed = parsePokerStars(text);
      expect(parsed.skipped, name).toEqual([]);
      expect(parsed.records.length, name).toBeGreaterThanOrEqual(20);
      expect(parsed.records.every((record) => record.id.startsWith('demo-')), name).toBe(true);
    }
  });
});
