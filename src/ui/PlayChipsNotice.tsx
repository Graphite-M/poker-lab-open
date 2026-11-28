import { ShieldCheck, X } from 'lucide-react';
import { useSyncExternalStore, type ReactElement } from 'react';
import { readJson, writeJson } from '../storage/local';
import { PLAY_CHIPS_LINE } from '../text/en';

const SEEN_KEY = 'poker-lab:play-chips-seen';

/** Whether the player has closed the first-open line; shared, so the same line is never shown twice at once. */
let seen = readJson(SEEN_KEY) === true;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function markSeen(): void {
  writeJson(SEEN_KEY, true);
  seen = true;
  for (const listener of listeners) listener();
}

const useSeen = (): boolean => useSyncExternalStore(subscribe, () => seen);

interface PlayChipsLineProps {
  className?: string;
  /** Leave the line out while the first-open line at the top still shows it. */
  afterFirstOpen?: boolean;
}

/** The play-chips line as a quiet note, where hand histories are imported. */
export function PlayChipsLine({ className = '', afterFirstOpen = false }: PlayChipsLineProps): ReactElement | null {
  const closed = useSeen();
  if (afterFirstOpen && !closed) return null;
  return (
    <p data-play-chips="" className={`flex items-start gap-1.5 text-[12.5px] leading-snug text-chalk-soft ${className}`}>
      <ShieldCheck size={14} aria-hidden="true" className="mt-px shrink-0 text-emerald" />
      {PLAY_CHIPS_LINE}
    </p>
  );
}

/** The same line at the top of the app on the first open, until the player closes it. */
export function FirstOpenNotice(): ReactElement | null {
  const closed = useSeen();
  if (closed) return null;
  return (
    <div role="note" data-play-chips="first-open" className="mb-4 flex items-center justify-between gap-3 rounded-[10px] border border-hair-2 bg-panel-2 px-4 py-2.5">
      <PlayChipsLine className="text-[13.5px]! text-chalk!" />
      <button
        type="button"
        aria-label="Close"
        onClick={markSeen}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] text-chalk-soft transition-colors hover:bg-white/[.05] hover:text-chalk"
      >
        <X size={15} aria-hidden="true" />
      </button>
    </div>
  );
}
