import { describe, expect, it } from 'vitest';
import { closeOnEscape, containTabFocus, restoreFocusOnClose, type FocusTarget, type TabFocusEvent } from './modalFocus';

function tabEvent(shiftKey = false): TabFocusEvent & { prevented: boolean } {
  return {
    key: 'Tab',
    shiftKey,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
  };
}

function focusTarget(label: string, focusOrder: string[]): FocusTarget {
  return { focus: () => { focusOrder.push(label); } };
}

describe('lineup dialog focus return', () => {
  it('closes on Escape and leaves other keys alone', () => {
    let prevented = false;
    let closed = 0;
    const close = (): void => { closed += 1; };
    closeOnEscape({ key: 'Tab', preventDefault: () => { prevented = true; } }, close);
    expect(prevented).toBe(false);
    expect(closed).toBe(0);
    closeOnEscape({ key: 'Escape', preventDefault: () => { prevented = true; } }, close);
    expect(prevented).toBe(true);
    expect(closed).toBe(1);
  });

  it('restores focus to the opener after close has rendered', () => {
    const scheduled: Array<() => void> = [];
    let focused = false;
    const opener: FocusTarget = { focus: () => { focused = true; } };

    restoreFocusOnClose(opener, (callback) => { scheduled.push(callback); });

    expect(focused).toBe(false);
    expect(scheduled).toHaveLength(1);
    scheduled[0]?.();
    expect(focused).toBe(true);
  });

  it('does nothing when there was no opener', () => {
    const scheduled: Array<() => void> = [];
    restoreFocusOnClose(null, (callback) => { scheduled.push(callback); });
    expect(scheduled).toHaveLength(0);
  });

  it('wraps forward from the last visible control and backward from the first', () => {
    const order: string[] = [];
    const first = focusTarget('first', order);
    const middle = focusTarget('middle', order);
    const last = focusTarget('last', order);
    const forward = tabEvent();
    const backward = tabEvent(true);

    containTabFocus(forward, [first, middle, last], last, null);
    containTabFocus(backward, [first, middle, last], first, null);

    expect(forward.prevented).toBe(true);
    expect(backward.prevented).toBe(true);
    expect(order).toEqual(['first', 'last']);
  });

  it('keeps ordinary movement and sends focus inside if it escaped the dialog', () => {
    const order: string[] = [];
    const first = focusTarget('first', order);
    const middle = focusTarget('middle', order);
    const last = focusTarget('last', order);
    const outside = focusTarget('outside', order);
    const ordinary = tabEvent();
    const forwardFromOutside = tabEvent();
    const backwardFromOutside = tabEvent(true);

    containTabFocus(ordinary, [first, middle, last], middle, null);
    containTabFocus(forwardFromOutside, [first, middle, last], outside, null);
    containTabFocus(backwardFromOutside, [first, middle, last], outside, null);

    expect(ordinary.prevented).toBe(false);
    expect(forwardFromOutside.prevented).toBe(true);
    expect(backwardFromOutside.prevented).toBe(true);
    expect(order).toEqual(['first', 'last']);
  });

  it('uses the dialog as a fallback if dynamic content has no focusable control', () => {
    const order: string[] = [];
    const dialog = focusTarget('dialog', order);
    const event = tabEvent();

    containTabFocus(event, [], null, dialog);

    expect(event.prevented).toBe(true);
    expect(order).toEqual(['dialog']);
  });

  it('does not intercept non-Tab keys', () => {
    const order: string[] = [];
    const event = { ...tabEvent(), key: 'Enter' };

    containTabFocus(event, [focusTarget('first', order)], null, null);

    expect(event.prevented).toBe(false);
    expect(order).toEqual([]);
  });

  it('does not restore focus to an opener that has been removed', () => {
    const scheduled: Array<() => void> = [];
    let focused = false;
    const opener: FocusTarget = { focus: () => { focused = true; }, isConnected: false };

    restoreFocusOnClose(opener, (callback) => { scheduled.push(callback); });
    scheduled[0]?.();

    expect(focused).toBe(false);
  });
});
