import { Info } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';

/**
 * A short on-demand explanation of one term, next to it: hover with a mouse, tap on a touch screen,
 * or focus with the keyboard; Escape, a tap elsewhere or leaving closes it.
 *
 * Built on the WAI-ARIA tooltip pattern (https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/): the
 * trigger keeps focus and points at a `role="tooltip"` element with `aria-describedby`, so a screen
 * reader reads the sentence with the button even while it is hidden on screen. A click also toggles
 * it, as a "toggletip" does (https://inclusive-components.design/tooltips-toggletips/), because touch
 * screens have no hover. The text is one plain sentence with the numbers on screen.
 */

interface InfoTipProps {
  /** The term explained, for the button's name: "What is call price?". */
  term: string;
  children: ReactNode;
}

const EDGE = 8;

export function InfoTip({ term, children }: InfoTipProps): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [shift, setShift] = useState(0);
  const wrapper = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLSpanElement>(null);
  /** How the last press started: a mouse click keeps the hover bubble open, a tap toggles it. */
  const pressedWith = useRef<string>('');

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && wrapper.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  // Keep the bubble on screen: measured once it is shown, then nudged inside the viewport.
  useLayoutEffect(() => {
    if (!open || bubble.current === null) {
      setShift(0);
      return;
    }
    const rect = bubble.current.getBoundingClientRect();
    // The layout width, not innerWidth: a phone browser may widen innerWidth to fit the overflowing bubble itself.
    const right = document.documentElement.clientWidth - EDGE;
    if (rect.left < EDGE) setShift(EDGE - rect.left);
    else if (rect.right > right) setShift(right - rect.right);
  }, [open]);

  return (
    <span
      ref={wrapper}
      className="relative inline-flex align-middle"
      onPointerEnter={(event) => {
        if (event.pointerType === 'mouse') setOpen(true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === 'mouse') setOpen(false);
      }}
    >
      <button
        type="button"
        aria-label={`What is ${term}?`}
        aria-describedby={id}
        aria-expanded={open}
        onPointerDown={(event) => {
          pressedWith.current = event.pointerType;
        }}
        onKeyDown={() => {
          pressedWith.current = '';
        }}
        onClick={() => {
          if (pressedWith.current === 'mouse') setOpen(true);
          else setOpen((current) => !current);
        }}
        onFocus={(event) => {
          // Keyboard focus shows it; a tap's focus leaves it to the tap itself.
          if (event.currentTarget.matches(':focus-visible')) setOpen(true);
        }}
        onBlur={() => {
          setOpen(false);
        }}
        className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full text-chalk-mute transition-colors hover:text-chalk focus-visible:text-chalk"
      >
        <Info size={13} strokeWidth={2} aria-hidden="true" />
      </button>
      <span
        ref={bubble}
        id={id}
        role="tooltip"
        hidden={!open}
        style={{ transform: `translateX(calc(-50% + ${String(shift)}px))` }}
        className="absolute left-1/2 top-full z-50 mt-1.5 w-max max-w-[min(280px,calc(100vw-32px))] rounded-[9px] border border-hair-2 bg-panel-3 px-3 py-2 text-left text-[12.5px] font-medium normal-case leading-snug tracking-normal text-chalk shadow-[0_12px_28px_-12px_rgba(0,0,0,0.8)]"
      >
        {children}
      </span>
    </span>
  );
}
