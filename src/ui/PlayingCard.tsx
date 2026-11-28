import type { CSSProperties, ReactElement } from 'react';
import { RANK_SYMBOLS, rankOf, suitOf, type Card } from '../core/cards';
import { cardName } from '../text/en';
import { Suit, suitTone } from './Suit';

export type CardSize = 'xs' | 'sm' | 'md' | 'lg';

interface PlayingCardProps {
  /** The card to show, or null for a card lying face down. */
  card: Card | null;
  size?: CardSize;
  /** Position in a row of freshly dealt cards; staggers the deal animation. */
  dealOrder?: number;
  dimmed?: boolean;
}

/** Outer size of a card. Medium and large cards scale responsively with the table. */
export const CARD_BOX: Record<CardSize, string> = {
  xs: 'pcard pcard-xs',
  sm: 'pcard pcard-sm',
  md: 'pcard pcard-md',
  lg: 'pcard pcard-lg',
};

const DEAL_STAGGER_MS = 60;

const rankText = (card: Card): string => {
  const symbol = RANK_SYMBOLS.charAt(rankOf(card));
  return symbol === 'T' ? '10' : symbol;
};

export function PlayingCard({ card, size = 'md', dealOrder, dimmed = false }: PlayingCardProps): ReactElement {
  const dealing: CSSProperties | undefined =
    dealOrder === undefined ? undefined : { animationDelay: `${String(dealOrder * DEAL_STAGGER_MS)}ms` };
  const motion = dealOrder === undefined ? '' : 'animate-deal';
  const fade = dimmed ? 'opacity-45 saturate-50' : '';

  if (card === null) {
    return (
      <span
        role="img"
        aria-label="Face-down card"
        style={dealing}
        className={`${CARD_BOX[size]} ${motion} ${fade} card-back`}
      />
    );
  }

  const suit = suitOf(card);
  const rank = rankText(card);
  const tone = suitTone(suit);

  if (size === 'xs') {
    return (
      <span role="img" aria-label={cardName(card)} className={`${CARD_BOX.xs} ${fade} ${tone} card-face`}>
        <span className={`card-rank ${rank === '10' ? 'card-rank-10' : ''}`}>{rank}</span>
        <Suit suit={suit} className="h-[8px] w-[8px]" />
      </span>
    );
  }

  return (
    <span role="img" aria-label={cardName(card)} style={dealing} className={`${CARD_BOX[size]} ${motion} ${fade} ${tone} card-face`}>
      <span className="card-index">
        <span className={`card-rank ${rank === '10' ? 'card-rank-10' : ''}`}>{rank}</span>
        <Suit suit={suit} className="card-index-suit" />
      </span>
      <Suit suit={suit} className="card-pip" />
    </span>
  );
}

interface CardFanProps {
  cards: readonly (Card | null)[];
  size?: CardSize;
  dimmed?: boolean;
  /** Deal the cards in with a stagger. */
  deal?: boolean;
}

/** Hole cards laid out cleanly side-by-side with explicit spacing and zero overlap. */
export function CardFan({ cards, size = 'lg', dimmed = false, deal = true }: CardFanProps): ReactElement {
  const gap = size === 'sm' ? 'gap-1.5' : 'gap-2';
  return (
    <span className={`flex items-center ${gap}`}>
      {cards.map((card, order) => (
        <PlayingCard key={card ?? `back-${String(order)}`} card={card} size={size} dealOrder={deal ? order : undefined} dimmed={dimmed} />
      ))}
    </span>
  );
}

/** Community cards shown cleanly only once flop, turn, or river cards have been dealt. */
export function BoardSlots({ cards, size = 'md' }: { cards: readonly Card[]; size?: CardSize }): ReactElement | null {
  if (cards.length === 0) return null;
  return (
    <div className="flex items-center justify-center gap-1.5 sm:gap-2">
      {cards.map((card, slot) => (
        <PlayingCard key={card} card={card} size={size} dealOrder={slot < 3 ? slot : 0} />
      ))}
    </div>
  );
}
