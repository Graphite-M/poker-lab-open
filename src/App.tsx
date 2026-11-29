import { ChartColumn, GraduationCap, Grid3x3, Percent, Swords, type LucideIcon } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { readJson, writeJson } from './storage/local';
import { AnalysisTab } from './tabs/AnalysisTab';
import { OddsTab } from './tabs/OddsTab';
import { SchemasTab } from './tabs/SchemasTab';
import { SparringTab } from './tabs/sparring/SparringTab';
import { TrainerTab } from './tabs/TrainerTab';
import type { PracticeFocus } from './trainer/drills';
import { useDeck, type Deck } from './ui/deck';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { FirstOpenNotice } from './ui/PlayChipsNotice';
import { Suit } from './ui/Suit';
import { SolverTransferPractice } from './ui/SolverTransferPractice';

type TabId = 'schemas' | 'trainer' | 'sparring' | 'odds' | 'analysis';

const TABS: readonly { id: TabId; label: string; icon: LucideIcon }[] = [
  { id: 'schemas', label: 'Starting Hands', icon: Grid3x3 },
  { id: 'trainer', label: 'Practice', icon: GraduationCap },
  { id: 'sparring', label: 'Play Table', icon: Swords },
  { id: 'odds', label: 'Win Odds', icon: Percent },
  { id: 'analysis', label: 'Stats', icon: ChartColumn },
];

const TAB_STORAGE_KEY = 'poker-lab:tab';

function rememberedTab(): TabId | null {
  const stored = readJson(TAB_STORAGE_KEY);
  return TABS.find((tab) => tab.id === stored)?.id ?? null;
}

/** Two- or four-color deck toggle in the sidebar footer. */
function DeckToggle({ deck, onChange }: { deck: Deck; onChange: (deck: Deck) => void }): ReactElement {
  const options: readonly { value: Deck; label: string }[] = [
    { value: 2, label: '2-color' },
    { value: 4, label: '4-color' },
  ];
  return (
    <div role="radiogroup" aria-label="Deck" className="flex gap-1 rounded-[10px] border border-hair bg-panel p-1">
      {options.map((option) => {
        const chosen = option.value === deck;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            onClick={() => {
              onChange(option.value);
            }}
            className={`${chosen ? 'bg-panel-3 text-chalk shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-chalk-soft hover:text-chalk'} flex min-h-[44px] flex-1 flex-col items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-[11.5px] font-semibold transition-colors`}
          >
            <span className={`${chosen ? 'opacity-100' : 'opacity-80'} flex gap-px rounded-[4px] bg-card px-[3px] py-[2px]`}>
              {(option.value === 2 ? [0, 1] : [0, 1, 2, 3]).map((suit) => (
                <Suit key={suit} suit={suit} className={`deck-${String(option.value)}-${String(suit)} h-[10px] w-[10px]`} />
              ))}
            </span>
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function App({ openTable = false }: { openTable?: boolean } = {}): ReactElement {
  const [active, setActive] = useState<TabId | null>(() => openTable ? 'sparring' : rememberedTab());
  const [deck, setDeck] = useDeck();
  const [practiceFocus, setPracticeFocus] = useState<PracticeFocus | null>(null);

  const open = (tab: TabId, focus: PracticeFocus | null = null): void => {
    if (tab === active) return;
    setPracticeFocus(focus);
    setActive(tab);
    writeJson(TAB_STORAGE_KEY, tab);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-[1440px] flex-col md:flex-row">
      <nav
        aria-label="Sections"
        className="fixed inset-x-0 bottom-0 z-40 min-h-[var(--tabbar-h)] border-t border-hair bg-room-deep/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:sticky md:pb-0 md:top-0 md:flex md:h-dvh md:w-[216px] md:shrink-0 md:flex-col md:border-r md:border-t-0 md:bg-room-deep md:px-3.5 md:py-6 md:backdrop-blur-none"
      >
        <p className="hidden items-center gap-2.5 px-2.5 pb-7 md:flex">
          <Suit suit={0} className="h-[17px] w-[17px] text-emerald" />
          <span className="text-[18px] font-bold leading-none tracking-[-0.025em] text-chalk">Poker Lab</span>
        </p>
        <ul className="flex md:flex-col md:gap-1">
          {TABS.map(({ id, label, icon: Icon }) => {
            const current = id === (active ?? 'trainer');
            return (
              <li key={id} className="flex-1">
                <button
                  type="button"
                  aria-current={current ? 'page' : undefined}
                  onClick={() => {
                    open(id);
                  }}
                  className={`${current ? 'bg-panel-2 text-chalk md:border md:border-hair' : 'text-chalk-soft hover:text-chalk md:border md:border-transparent md:hover:bg-white/[.03]'} relative flex w-full flex-col items-center gap-1 px-1 py-2 text-[11.5px] font-semibold transition-colors md:h-10 md:flex-row md:gap-2.5 md:rounded-[9px] md:px-2.5 md:py-0 md:text-[14px]`}
                >
                  <Icon
                    size={16}
                    strokeWidth={current ? 2.2 : 1.8}
                    aria-hidden="true"
                    className={current ? 'text-emerald' : 'text-chalk-mute'}
                  />
                  {label}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mt-auto hidden md:block">
          <DeckToggle deck={deck} onChange={setDeck} />
        </div>
      </nav>

      <main className="min-w-0 flex-1 px-4 pb-[calc(var(--tabbar-h)+40px+env(safe-area-inset-bottom))] pt-5 md:px-8 md:pb-10 md:pt-6">
        <FirstOpenNotice />
        <ErrorBoundary key={active}>
          {active === null && (
            <section aria-labelledby="starter-heading" className="mx-auto max-w-[760px]">
              <h1 id="starter-heading" className="mb-3 text-[22px] font-semibold tracking-tight text-chalk">Synthetic river hand</h1>
              <SolverTransferPractice starter />
            </section>
          )}
          {active === 'schemas' && <SchemasTab />}
          {active === 'trainer' && <TrainerTab initialFocus={practiceFocus} />}
          {active === 'sparring' && <SparringTab />}
          {active === 'odds' && <OddsTab />}
          {active === 'analysis' && (
            <AnalysisTab
              onPractice={(focus) => {
                open('trainer', focus);
              }}
            />
          )}
        </ErrorBoundary>
      </main>
    </div>
  );
}
