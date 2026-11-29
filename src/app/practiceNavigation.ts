import type { MouseEvent } from 'react';

export type PracticePage = 'home' | 'table' | 'lab';

export function currentPracticePage(): PracticePage {
  const params = new URLSearchParams(window.location.search);
  if (params.has('r9-lab')) return 'lab';
  return params.has('play-table') ? 'table' : 'home';
}

export function onPracticeNavigation(listener: () => void): () => void {
  window.addEventListener('popstate', listener);
  return () => window.removeEventListener('popstate', listener);
}

/** Keep the live hand and its per-seat memory when switching between the table and lab. */
export function navigatePracticePage(event: MouseEvent<HTMLAnchorElement>): void {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.currentTarget;
  if (link.target && link.target !== '_self') return;
  event.preventDefault();
  window.history.pushState(null, '', link.href);
  window.dispatchEvent(new Event('popstate'));
  window.scrollTo({ top: 0 });
}
