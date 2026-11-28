import type { ReactElement } from 'react';

/* One closed path per suit on a 24-unit grid, so a hairline stroke in the same colour keeps every edge crisp. */
const SPADE =
  'M12 2.2C9.6 6.2 3.2 9.6 3.2 14.1a4.4 4.4 0 0 0 7.9 2.6c-.3 2-1.2 3.6-2.6 4.8h7c-1.4-1.2-2.3-2.8-2.6-4.8a4.4 4.4 0 0 0 7.9-2.6c0-4.5-6.4-7.9-8.8-11.9z';
const HEART = 'M12 21.2C5.2 15.9 2.6 12.4 2.6 8.6A4.9 4.9 0 0 1 12 6.4a4.9 4.9 0 0 1 9.4 2.2c0 3.8-2.6 7.3-9.4 12.6z';
const DIAMOND = 'M12 1.8c1.9 3.7 4.5 7.1 7.7 10.2-3.2 3.1-5.8 6.5-7.7 10.2-1.9-3.7-4.5-7.1-7.7-10.2C7.5 8.9 10.1 5.5 12 1.8z';
/** Three lobes traced as one outline, with a flared stem. */
const CLUB =
  'M11.1 15.65A4.5 4.5 0 1 1 7.85 8.95A4.5 4.5 0 1 1 16.15 8.95A4.5 4.5 0 1 1 12.9 15.65Q13 19.8 15.4 21.5H8.6Q11 19.8 11.1 15.65Z';

const PATHS = [SPADE, HEART, DIAMOND, CLUB] as const;

/** Suit indexes follow the card encoding: 0 spades, 1 hearts, 2 diamonds, 3 clubs. */
export const isRedSuit = (suit: number): boolean => suit === 1 || suit === 2;

/** Colour class of a suit; follows the two- or four-colour deck setting. */
export const suitTone = (suit: number): string => `suit-${String(suit)}`;

interface SuitProps {
  suit: number;
  className?: string;
}

/** A suit symbol drawn for this lab, coloured by the surrounding text colour. */
export function Suit({ suit, className }: SuitProps): ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth={0.6}
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d={PATHS[suit] ?? SPADE} />
    </svg>
  );
}
