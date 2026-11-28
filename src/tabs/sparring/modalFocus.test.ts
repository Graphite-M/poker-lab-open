import { describe, expect, it } from 'vitest';
import { closeOnEscape, restoreFocusOnClose, type FocusTarget } from './modalFocus';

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
});
