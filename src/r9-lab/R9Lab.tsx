import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useMemo, type ReactElement } from 'react';
import { navigatePracticePage } from '../app/practiceNavigation';
import { BoardSlots, CardFan } from '../ui/PlayingCard';
import { buildR9Comparison, formatR9Action, type PublicR9Offer, type R9StyleCase } from './scenario';

function OfferLine({ offer }: { offer: PublicR9Offer }): ReactElement {
  return (
    <li className="flex min-h-10 items-center justify-between gap-3 border-b border-hair py-2 last:border-0">
      <span className="text-[13px] text-chalk-soft">Bet {offer.riverBet} chips into {offer.potBeforeBet} chips</span>
      <span className={`inline-flex min-w-16 items-center justify-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${offer.response === 'fold' ? 'bg-panel-3 text-chalk-soft' : 'bg-emerald/15 text-emerald'}`}>
        {offer.response === 'fold' ? 'Fold' : 'Call'}
      </span>
    </li>
  );
}

function StylePanel({ scenario }: { scenario: R9StyleCase }): ReactElement {
  return (
    <article className="panel min-w-0 p-4 sm:p-5" aria-labelledby={`${scenario.id}-heading`}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div>
          <h2 id={`${scenario.id}-heading`} className="text-[16px] font-semibold tracking-tight text-chalk">{scenario.label}</h2>
          <p className="mt-1 text-[12px] text-chalk-mute">{scenario.offers.length} public responses</p>
        </div>
      </header>

      <ol aria-label={`${scenario.label} public river responses`} className="mb-4">
        {scenario.offers.map((offer) => <OfferLine key={offer.handIndex} offer={offer} />)}
      </ol>

      <div className="flex items-center justify-between gap-3 border-t border-hair pt-3">
        <span className="label">Agent's action</span>
        <span aria-live="polite" className={`rounded-[9px] px-3 py-2 text-[14px] font-semibold ${scenario.action.type === 'bet' || scenario.action.type === 'raise' ? 'bg-crimson/15 text-crimson' : scenario.action.type === 'check' || scenario.action.type === 'call' ? 'bg-emerald/15 text-emerald' : 'bg-panel-3 text-chalk-soft'}`}>
          {formatR9Action(scenario.action)}
        </span>
      </div>
    </article>
  );
}

export function R9Lab(): ReactElement {
  const comparison = useMemo(() => buildR9Comparison(), []);
  return (
    <section aria-labelledby="r9-lab-heading" className="mx-auto w-full max-w-[1040px] px-4 pb-8 pt-5 md:px-8 md:pt-6">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 id="r9-lab-heading" className="text-[22px] font-semibold leading-tight tracking-tight text-chalk">Compare two styles</h1>
          <span className="max-w-full rounded-full border border-hair-2 bg-panel-2 px-2.5 py-1 text-[11px] font-semibold leading-tight text-chalk-soft">LEM Poker Lite R9</span>
        </div>
        <a
          href="?play-table"
          onClick={navigatePracticePage}
          className="inline-flex min-h-11 items-center gap-2 rounded-[9px] border border-hair-2 bg-panel px-3.5 text-[13px] font-semibold text-chalk-soft transition-colors hover:bg-panel-2 hover:text-chalk"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          Play Table
        </a>
      </header>

      <section aria-label="Shared decision spot" className="panel mb-4 p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto_1.4fr] sm:items-center">
          <div>
            <p className="label mb-2">Agent's hand</p>
            <CardFan cards={comparison.view.hole} size="sm" deal={false} />
          </div>
          <div className="hidden text-chalk-mute sm:block"><ArrowRight size={16} aria-hidden="true" /></div>
          <div>
            <p className="label mb-2">River</p>
            <BoardSlots cards={comparison.view.board} size="sm" />
          </div>
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-hair pt-3 text-[12px]">
          <div><dt className="text-chalk-mute">Pot</dt><dd className="mt-1 font-semibold text-chalk">{comparison.view.pot} chips</dd></div>
          <div><dt className="text-chalk-mute">To call</dt><dd className="mt-1 font-semibold text-chalk">{comparison.view.toCall} chips</dd></div>
          <div><dt className="text-chalk-mute">Shared base</dt><dd className="mt-1 font-semibold text-chalk">{formatR9Action(comparison.baseAction)}</dd></div>
        </dl>
      </section>

      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-chalk">Agent decisions</h2>
        <span className="text-[11px] text-chalk-mute">Same cards, pot, base, and random value</span>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <StylePanel scenario={comparison.foldHeavy} />
        <StylePanel scenario={comparison.callHeavy} />
      </div>
      <p className="mt-3 text-[11px] leading-5 text-chalk-mute">
        Controlled synthetic histories. The agent receives only public action logs; no opponent hole cards are supplied.
      </p>
    </section>
  );
}
