import { useState } from 'react';
import { readJson, writeJson } from '../storage/local';

export type Deck = 2 | 4;

const DECK_STORAGE_KEY = 'poker-lab:deck';

export function storedDeck(): Deck {
  return readJson(DECK_STORAGE_KEY) === 4 ? 4 : 2;
}

/** Puts the deck on the page: four colours swap the suit colour variables in the stylesheet. */
export function applyDeck(deck: Deck): void {
  if (deck === 4) document.documentElement.dataset.deck = '4';
  else delete document.documentElement.dataset.deck;
}

/** The two- or four-colour deck, remembered in the browser. */
export function useDeck(): [Deck, (deck: Deck) => void] {
  const [deck, setDeck] = useState<Deck>(storedDeck);
  const choose = (next: Deck): void => {
    setDeck(next);
    applyDeck(next);
    writeJson(DECK_STORAGE_KEY, next);
  };
  return [deck, choose];
}
