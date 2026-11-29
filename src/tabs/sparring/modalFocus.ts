export interface FocusTarget {
  focus: (options?: FocusOptions) => void;
  isConnected?: boolean;
}

export type FocusScheduler = (callback: () => void) => void;

export interface TabFocusEvent {
  key: string;
  shiftKey: boolean;
  preventDefault: () => void;
}

export function closeOnEscape(event: { key: string; preventDefault: () => void }, onClose: () => void): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  onClose();
}

export function restoreFocusOnClose(target: FocusTarget | null, schedule: FocusScheduler): void {
  if (target === null) return;
  schedule(() => {
    if (target.isConnected === false) return;
    target.focus({ preventScroll: true });
  });
}

/** Keeps keyboard focus inside the active dialog using its current, visible controls. */
export function containTabFocus(
  event: TabFocusEvent,
  focusables: readonly FocusTarget[],
  active: FocusTarget | null,
  fallback: FocusTarget | null,
): void {
  if (event.key !== 'Tab') return;

  if (focusables.length === 0) {
    event.preventDefault();
    if (fallback !== null) fallback.focus();
    return;
  }

  const activeIndex = active === null ? -1 : focusables.indexOf(active);
  const lastIndex = focusables.length - 1;
  const wrapsBackward = event.shiftKey && activeIndex <= 0;
  const wrapsForward = !event.shiftKey && (activeIndex < 0 || activeIndex === lastIndex);
  if (!wrapsBackward && !wrapsForward) return;

  event.preventDefault();
  const target = wrapsBackward ? focusables[lastIndex] : focusables[0];
  // Allow the browser to scroll the long dialog to its first or last control.
  target?.focus();
}
