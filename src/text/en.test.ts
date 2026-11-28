import { describe, expect, it } from 'vitest';
import { AGENT_NAME, DRILL_NAME, formatBb, formatChipsLabel, formatSignedBb, handClassCellLabel, handClassName } from './en';

describe('UI formatting and plain-English labels', () => {
  it('scales big-blind engine amounts cleanly to chips (1 BB = 10 chips) with zero BB suffix', () => {
    expect(formatBb(1000, 10)).toBe('1,000');
    expect(formatBb(5, 10)).toBe('5');
    expect(formatBb(10, 10)).toBe('10');
    expect(formatBb(45, 10)).toBe('45');
    expect(formatBb(26.4, 1)).toBe('264');
    expect(formatBb(72.8, 1)).toBe('728');
    expect(formatBb(0, 10)).toBe('0');
    expect(formatSignedBb(4.5)).toBe('+45');
    expect(formatSignedBb(-3)).toBe('-30');
    expect(formatSignedBb(0)).toBe('0');
    expect(formatChipsLabel(45, 10)).toBe('45 chips');
  });

  it('uses self-explanatory amateur-friendly names for styles, drills, and hand classes', () => {
    expect(AGENT_NAME).toEqual({
      station: 'Loose Caller',
      rock: 'Cautious',
      maniac: 'Aggressive',
      solid: 'Balanced',
    });
    expect(DRILL_NAME).toEqual({
      preflop: 'Before Flop',
      postflop: 'After Flop',
      price: 'Call Price',
      ranking: 'Winning Hand',
      solver: 'Turn & River Coach',
    });
    expect(handClassName('AKs')).toBe('Ace-king, same suit');
    expect(handClassName('AKo')).toBe('Ace-king, different suits');
    expect(handClassName('TT')).toBe('Pair of tens');
    expect(handClassName('T9s')).toBe('Ten-nine, same suit');
    expect(handClassCellLabel('T9s')).toBe('10 9');
  });
});
