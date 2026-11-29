import { describe, expect, it } from 'vitest';
import { evaluateRiverPriceBet, riverBreakEvenCallAmountChips, riverCallValueChips, riverPriceBetRanges, riverPriceBetStep } from './riverPrice';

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

  it('validates full integer price ranges and rejects rounding, stack, and recorded-price ambiguities', () => {
    const input = {
      potBeforeBetChips: 300,
      winChancePct: 20,
      minBetChips: 10,
      maxBetChips: 500,
      effectiveStackChips: 500,
      recordedBetChips: 120,
      betStepChips: 1,
    };
    const ranges = riverPriceBetRanges(input);
    expect(ranges).not.toBeNull();
    expect(ranges?.callRanges).toContainEqual({ minChips: 10, maxChips: 94, stepChips: 1 });
    expect(ranges?.foldRanges).toEqual([
      { minChips: 106, maxChips: 119, stepChips: 1 },
      { minChips: 121, maxChips: 500, stepChips: 1 },
    ]);
    expect(ranges?.alternativeBetCount).toBe(479);
    expect(evaluateRiverPriceBet(input, 90)).toMatchObject({ betChips: 90, correctAction: 'call' });
    expect(evaluateRiverPriceBet(input, 110)).toMatchObject({ betChips: 110, correctAction: 'fold' });
    expect(evaluateRiverPriceBet(input, 95)).toBeNull();
    expect(evaluateRiverPriceBet(input, 100)).toBeNull();
    expect(evaluateRiverPriceBet(input, 120)).toBeNull();
    expect(evaluateRiverPriceBet(input, 501)).toBeNull();
    expect(evaluateRiverPriceBet(input, 90.5)).toBeNull();
    expect(evaluateRiverPriceBet(input, '90')).toBeNull();
  });

  it('enforces chip increments and returns no exercise when the only safe price is the recorded bet', () => {
    const stepped = {
      potBeforeBetChips: 300,
      winChancePct: 20,
      minBetChips: 10,
      maxBetChips: 200,
      effectiveStackChips: 200,
      recordedBetChips: 100,
      betStepChips: 2,
    };
    expect(evaluateRiverPriceBet(stepped, 12)?.correctAction).toBe('call');
    expect(evaluateRiverPriceBet(stepped, 11)).toBeNull();
    expect(evaluateRiverPriceBet(stepped, 100)).toBeNull();
    expect(riverPriceBetStep(10)).toBe(1);
    expect(riverPriceBetStep(5)).toBe(2);
    expect(riverPriceBetStep(25)).toBe(2);
    expect(riverPriceBetStep(2.5)).toBeNull();
    expect(riverPriceBetRanges({ ...stepped, minBetChips: 10, maxBetChips: 10, effectiveStackChips: 10, recordedBetChips: 10 })).toBeNull();
  });
});
