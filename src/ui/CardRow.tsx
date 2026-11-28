import type { ReactElement } from 'react';
import type { Card } from '../core/cards';
import { PlayingCard, type CardSize } from './PlayingCard';

interface CardRowProps {
  label: string;
  cards: readonly Card[];
  size: CardSize;
}

/** A named row of cards, dealt one after another. */
export function CardRow({ label, cards, size }: CardRowProps): ReactElement {
  return (
    <div>
      <p className="label mb-2">{label}</p>
      <div className="flex gap-1.5">
        {cards.map((card, index) => (
          <PlayingCard key={card} card={card} size={size} dealOrder={index} />
        ))}
      </div>
    </div>
  );
}
