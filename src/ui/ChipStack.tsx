import type { ReactElement } from 'react';

type Denomination = 'slate' | 'crimson' | 'emerald' | 'blue';

/** Semantic chip dot color scaled by bet size in big blinds. */
export function denominationOf(bigBlinds: number): Denomination {
  if (bigBlinds < 1) return 'slate';
  if (bigBlinds < 5) return 'crimson';
  if (bigBlinds < 25) return 'emerald';
  return 'blue';
}

interface ChipStackProps {
  /** Amount in big blinds; decides the chip indicator tone. */
  bigBlinds: number;
}

/** Minimal 10px chip indicator dot. */
export function ChipStack({ bigBlinds }: ChipStackProps): ReactElement {
  return <span aria-hidden="true" className={`chip-dot chip-dot-${denominationOf(bigBlinds)}`} />;
}

interface BetChipsProps {
  bigBlinds: number;
  /** Formatted bet amount text (e.g. "30"). */
  text: string;
}

/** Compact dark bet pill with a minimal chip dot and tabular amount. */
export function BetChips({ bigBlinds, text }: BetChipsProps): ReactElement {
  return (
    <span className="amount-pill tabular">
      <ChipStack bigBlinds={bigBlinds} />
      <span>{text}</span>
    </span>
  );
}
