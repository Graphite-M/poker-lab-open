import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { R9Lab } from './R9Lab';
import { buildR9Comparison } from './scenario';

describe('LEM Poker Lite R9 style comparison', () => {
  it('builds paired legal public histories and computes a different action for the shared river spot', () => {
    const comparison = buildR9Comparison();
    const sharedOffers = comparison.foldHeavy.offers.map(({ handIndex, potBeforeBet, riverBet }) => ({
      handIndex,
      potBeforeBet,
      riverBet,
    }));

    expect(comparison.foldHeavy.offers).toHaveLength(3);
    expect(comparison.callHeavy.offers).toHaveLength(3);
    expect(comparison.foldHeavy.offers.map(({ response }) => response)).toEqual(['fold', 'fold', 'fold']);
    expect(comparison.callHeavy.offers.map(({ response }) => response)).toEqual(['call', 'call', 'call']);
    expect(comparison.callHeavy.offers.map(({ handIndex, potBeforeBet, riverBet }) => ({
      handIndex,
      potBeforeBet,
      riverBet,
    }))).toEqual(sharedOffers);
    expect(comparison.foldHeavy.offerInputs).toEqual(comparison.callHeavy.offerInputs);
    expect(comparison.view.street).toBe('river');
    expect(comparison.view.opponents).toBe(1);
    expect(comparison.view.pot).toBe(20);
    expect(comparison.view.board).toHaveLength(5);
    expect(comparison.foldHeavy.action).not.toEqual(comparison.callHeavy.action);
    expect(comparison.foldHeavy.trace?.selected).toEqual(comparison.foldHeavy.action);
    expect(comparison.callHeavy.trace?.selected).toEqual(comparison.callHeavy.action);
  });

  it('repeats the same comparison from the same fixed public example', () => {
    const first = buildR9Comparison();
    const second = buildR9Comparison();
    expect(first.view).toEqual(second.view);
    expect(first.baseAction).toEqual(second.baseAction);
    expect(first.randomValue).toBe(second.randomValue);
    expect(first.foldHeavy.offers).toEqual(second.foldHeavy.offers);
    expect(first.callHeavy.offers).toEqual(second.callHeavy.offers);
    expect(first.foldHeavy.action).toEqual(second.foldHeavy.action);
    expect(first.callHeavy.action).toEqual(second.callHeavy.action);
  });

  it('renders the public response histories, chip units, and the Play Table route', () => {
    const markup = renderToStaticMarkup(<R9Lab />);
    expect(markup).toContain('Compare two styles');
    expect(markup).toContain('Fold-heavy');
    expect(markup).toContain('Call-heavy');
    expect(markup).toContain('LEM Poker Lite R9');
    expect(markup).toContain('Agent&#x27;s hand');
    expect(markup).toContain('Agent&#x27;s action');
    expect(markup).toContain('Agent decisions');
    expect(markup.replaceAll('LEM Poker Lite R9', '')).not.toContain('R9');
    expect(markup).not.toContain('R9 action');
    expect(markup).not.toContain('R9 decisions');
    expect(markup).toContain('chips');
    expect(markup).toContain('href="?play-table"');
    expect(markup).toContain('Controlled synthetic histories');
    expect(markup).not.toContain('Opponent&#x27;s hand');
  });
});
