import { Check, X } from 'lucide-react';
import type { ReactElement } from 'react';
import type { HeroDecision } from '../analysis/replay';
import { describeDecision } from '../text/en';

interface DecisionListProps {
  decisions: readonly HeroDecision[];
  /** The decision currently shown elsewhere, marked in the list. */
  selected?: HeroDecision | null;
  /** When given, every line becomes a button that selects that decision. */
  onSelect?: (decision: HeroDecision) => void;
}

function DecisionLine({ decision }: { decision: HeroDecision }): ReactElement {
  const text = describeDecision(decision);
  return (
    <>
      <span
        className={`${decision.followsSchema ? 'bg-[rgba(46,160,117,.14)] text-gain' : 'bg-[rgba(201,74,74,.14)] text-loss'} mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-full`}
      >
        {decision.followsSchema ? <Check size={14} strokeWidth={2.5} aria-label="match" /> : <X size={14} strokeWidth={2.5} aria-label="deviation" />}
      </span>
      <span className="text-chalk-soft">
        <span className="font-semibold text-chalk">{text.where}.</span>{' '}
        {decision.followsSchema ? `Matched the plan: ${text.done}.` : `Played: ${text.done}. Plan: ${text.advised}.`}
      </span>
    </>
  );
}

/** The hero's decisions in one hand, each marked as matching the strategy or deviating. */
export function DecisionList({ decisions, selected = null, onSelect }: DecisionListProps): ReactElement {
  return (
    <ol className="text-[14px]">
      {decisions.map((decision) => (
        <li key={decision.actionIndex} className="border-t border-hair first:border-t-0">
          {onSelect === undefined ? (
            <div className="flex gap-3 py-3">
              <DecisionLine decision={decision} />
            </div>
          ) : (
            <button
              type="button"
              aria-current={decision === selected ? 'step' : undefined}
              onClick={() => {
                onSelect(decision);
              }}
              className={`${decision === selected ? 'bg-panel-2 shadow-[inset_2px_0_0_var(--color-emerald)]' : 'hover:bg-white/[.025]'} -mx-3 flex w-[calc(100%+24px)] gap-3 rounded-[9px] px-3 py-3 text-left transition-colors`}
            >
              <DecisionLine decision={decision} />
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}
