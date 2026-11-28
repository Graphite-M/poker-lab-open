import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { handChartLabel, handShareLabel, SchemasTab, STARTING_HAND_CLASSES } from './SchemasTab';

describe('starting hand chart controls', () => {
  it('offers all 169 starting-hand classes in the narrow-screen picker', () => {
    expect(STARTING_HAND_CLASSES).toHaveLength(169);
    expect(new Set(STARTING_HAND_CLASSES).size).toBe(169);
    const markup = renderToStaticMarkup(<SchemasTab />);
    expect(markup).toContain('aria-label="Choose any of 169 starting hands"');
    expect((markup.match(/<option\b/g) ?? []).length).toBe(169);
    expect((markup.match(/class="range-cell/g) ?? []).length).toBe(169);
  });

  it('labels the playable percentage by position or raise situation', () => {
    expect(handShareLabel('early')).toBe('Hands to play from Early');
    expect(handShareLabel('raised')).toBe('Hands to continue vs a raise');
    expect(handChartLabel('early', 0.07)).toContain('7% of all starting hand combinations are recommended from Early');
    expect(handChartLabel('raised', 0.07)).toContain('7% of all starting hand combinations are recommended to continue against a raise');
  });
});
