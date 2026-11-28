export interface FocusTarget {
  focus: () => void;
}

export type FocusScheduler = (callback: () => void) => void;

export function closeOnEscape(event: { key: string; preventDefault: () => void }, onClose: () => void): void {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  onClose();
}

export function restoreFocusOnClose(target: FocusTarget | null, schedule: FocusScheduler): void {
  if (target === null) return;
  schedule(() => {
    target.focus();
  });
}
