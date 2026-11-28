import { describe, expect, it } from 'vitest';
import { createRng, parseCard, rankOf, suitOf } from './cards';
import { allHandClasses, chenScore, combosOf, handClassOf, sampleHand } from './hands';

const classOf = (a: string, b: string): string => handClassOf(parseCard(a), parseCard(b));

describe('hand classes', () => {
  it('writes the higher card first and marks suitedness', () => {
    expect(classOf('Ah', 'Kh')).toBe('AKs');
    expect(classOf('Kd', 'Ah')).toBe('AKo');
    expect(classOf('2c', 'Ad')).toBe('A2o');
    expect(classOf('7c', '7d')).toBe('77');
  });

  it('lists all 169 classes covering all 1326 combinations', () => {
    const classes = allHandClasses();
    expect(new Set(classes).size).toBe(169);
    expect(classes.reduce((sum, handClass) => sum + combosOf(handClass), 0)).toBe(1326);
  });

  it('deals two concrete cards that belong to the class', () => {
    const rng = createRng(3);
    for (const handClass of ['AKs', 'AKo', '77', 'T9s', '72o']) {
      const [first, second] = sampleHand(handClass, rng);
      expect(handClassOf(first, second)).toBe(handClass);
      expect(first).not.toBe(second);
    }
  });

  it('deals suited cards in one suit and offsuit cards in two', () => {
    const rng = createRng(11);
    const suited = sampleHand('QJs', rng);
    const offsuit = sampleHand('QJo', rng);
    expect(suitOf(suited[0])).toBe(suitOf(suited[1]));
    expect(suitOf(offsuit[0])).not.toBe(suitOf(offsuit[1]));
    expect(rankOf(suited[0])).toBe(10);
  });

  it('rejects text that is not a hand class', () => {
    expect(() => combosOf('AK')).toThrow(/hand class/i);
    expect(() => combosOf('KAs')).toThrow(/hand class/i);
  });
});

describe('chenScore', () => {
  it('matches the published values', () => {
    expect(chenScore('AA')).toBe(20);
    expect(chenScore('KK')).toBe(16);
    expect(chenScore('JJ')).toBe(12);
    expect(chenScore('22')).toBe(5);
    expect(chenScore('AKs')).toBe(12);
    expect(chenScore('AKo')).toBe(10);
    expect(chenScore('T9s')).toBe(8);
    expect(chenScore('72o')).toBe(-1);
  });
});
