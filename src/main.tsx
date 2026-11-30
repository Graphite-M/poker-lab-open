import { lazy, StrictMode, Suspense, useEffect, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { currentPracticePage, onPracticeNavigation } from './app/practiceNavigation';
import { applyDeck, storedDeck } from './ui/deck';
import { ErrorBoundary } from './ui/ErrorBoundary';
import './index.css';

const root = document.getElementById('root');
if (root === null) throw new Error('The page is missing its root element');

const R9Lab = lazy(() => import('./r9-lab/R9Lab').then(({ R9Lab }) => ({ default: R9Lab })));

function PokerLabPages() {
  const page = useSyncExternalStore(onPracticeNavigation, currentPracticePage);
  useEffect(() => {
    document.title = page === 'lab' ? 'Compare two styles · LEM Poker Lite R9' : 'Poker Lab · LEM Poker Lite R9';
  }, [page]);
  if (page !== 'lab') return <App openTable={page === 'table'} />;
  return (
    <ErrorBoundary>
      <Suspense fallback={<p role="status">Loading LEM Poker Lite R9…</p>}>
        <R9Lab />
      </Suspense>
    </ErrorBoundary>
  );
}

const params = new URLSearchParams(window.location.search);
if (params.has('nano-check')) {
  void import('./coach/NanoBatchPage').then(({ renderNanoBatchPage }) => {
    renderNanoBatchPage();
  }).catch((error: unknown) => {
    document.title = 'Poker Lab · Gemini Nano check';
    root.textContent = error instanceof Error ? error.message : 'The Nano check could not be loaded.';
  });
} else {
  applyDeck(storedDeck());
  createRoot(root).render(
    <StrictMode>
      <PokerLabPages />
    </StrictMode>,
  );
}
