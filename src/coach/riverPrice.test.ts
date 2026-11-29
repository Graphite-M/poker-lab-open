import { describe, expect, it } from 'vitest';
import { riverBreakEvenCallAmountChips, riverCallValueChips } from './riverPrice';

describe('river call value against a fixed range', () => {
  it('checks the positive and negative sides of the break-even boundary', () => {
    const threshold = riverBreakEvenCallAmountChips(300, 20);
    expect(threshold).toBe(100);
    expect(riverCallValueChips(300, 90, 20)).toBeCloseTo(6, 10);
    expect(riverCallValueChips(300, 110, 20)).toBeCloseTo(-6, 10);
    expect(riverCallValueChips(300, threshold ?? 0, 20)).toBeCloseTo(0, 10);
  });

  it('rejects a break-even price when the pot or estimated share cannot produce one', () => {
    expect(riverBreakEvenCallAmountChips(0, 20)).toBeNull();
    expect(riverBreakEvenCallAmountChips(300, 0)).toBeNull();
    expect(riverBreakEvenCallAmountChips(300, 50)).toBeNull();
    expect(riverBreakEvenCallAmountChips(Number.NaN, 20)).toBeNull();
  });
});
