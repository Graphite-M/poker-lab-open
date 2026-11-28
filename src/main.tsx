import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyDeck, storedDeck } from './ui/deck';
import './index.css';

const root = document.getElementById('root');
if (root === null) throw new Error('The page is missing its root element');

if (new URLSearchParams(window.location.search).has('nano-check')) {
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
      <App />
    </StrictMode>,
  );
}
