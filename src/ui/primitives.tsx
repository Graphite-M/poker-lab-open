import type { ButtonHTMLAttributes, ComponentPropsWithRef, ReactElement, ReactNode } from 'react';

interface SheetProps {
  title: string;
  /** Chips or controls set on the title line, right after the title. */
  meta?: ReactNode;
  /** Controls shown on the right of the title line. */
  actions?: ReactNode;
  children: ReactNode;
}

/** A dark graphite studio panel. */
export function Sheet({ title, meta, actions, children }: SheetProps): ReactElement {
  return (
    <section className="panel px-5 py-6 text-chalk sm:px-7 sm:py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-chalk">{title}</h2>
          {meta}
        </div>
        {actions}
      </header>
      {children}
    </section>
  );
}

/** A page title set straight on the canvas, for views whose focus is the poker table. */
export function PageTitle({ title, meta, actions }: Omit<SheetProps, 'children'>): ReactElement {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <h2 className="text-[22px] font-semibold leading-tight tracking-[-0.02em] text-chalk">{title}</h2>
        {meta}
      </div>
      {actions}
    </header>
  );
}

export type Tone = 'crimson' | 'emerald' | 'ink' | 'quiet' | 'ghost';

const TONE: Record<Tone, string> = {
  crimson: 'act-crimson',
  emerald: 'act-emerald',
  ink: 'bg-chalk text-ink hover:bg-white',
  quiet: 'border border-hair-2 bg-panel-2 text-chalk hover:border-white/20 hover:bg-panel-3',
  ghost: 'act-ghost',
};

interface ButtonProps extends ComponentPropsWithRef<'button'> {
  tone?: Tone;
  wide?: boolean;
}

export function Button({ tone = 'quiet', wide = false, className = '', type = 'button', ...rest }: ButtonProps): ReactElement {
  return (
    <button
      type={type}
      className={`${TONE[tone]} ${wide ? 'w-full' : ''} inline-flex min-h-[38px] items-center justify-center gap-2 rounded-[9px] px-3.5 text-[14px] font-semibold transition-[background-color,border-color,opacity,transform] active:translate-y-px disabled:opacity-35 ${className}`}
      {...rest}
    />
  );
}

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** Accessible name; the button shows only its icon. */
  label: string;
  size?: 32 | 40;
}

/** A square ghost button with an icon and an accessible name. */
export function IconButton({ label, size = 40, className = '', type = 'button', ...rest }: IconButtonProps): ReactElement {
  const box = size === 40 ? 'h-10 w-10 rounded-[10px]' : 'h-8 w-8 rounded-[8px]';
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`${box} inline-flex shrink-0 items-center justify-center border border-hair-2 bg-panel-2 text-chalk-soft transition-colors hover:border-white/25 hover:text-chalk active:translate-y-px disabled:opacity-35 disabled:hover:border-hair-2 disabled:hover:text-chalk-soft ${className}`}
      {...rest}
    />
  );
}

export interface SegmentedOption<Value extends string> {
  value: Value;
  label: string;
  icon?: ReactNode;
  description?: string;
}

interface SegmentedProps<Value extends string> {
  label: string;
  options: readonly SegmentedOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  compact?: boolean;
}

/** A compact row of mutually exclusive choices. */
export function Segmented<Value extends string>({ label, options, value, onChange, compact = false }: SegmentedProps<Value>): ReactElement {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex flex-wrap gap-1 rounded-[10px] border border-hair bg-panel p-1">
      {options.map((option) => {
        const chosen = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={chosen}
            title={option.description}
            onClick={() => {
              onChange(option.value);
            }}
            className={`${chosen ? 'bg-panel-3 text-chalk shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]' : 'text-chalk-soft hover:bg-white/[.03] hover:text-chalk'} ${compact ? 'min-h-[28px] px-2.5 text-[12.5px]' : 'min-h-[32px] px-3 text-[13.5px]'} inline-flex items-center gap-2 rounded-[7px] font-semibold transition-colors`}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface ToggleProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** Optional chip shown inside the same pill, after the label. */
  chip?: ReactNode;
}

/** A switch in a neutral pill: muted emerald track when on. */
export function Toggle({ label, checked, onChange, chip }: ToggleProps): ReactElement {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => {
        onChange(!checked);
      }}
      className="inline-flex min-h-[36px] items-center gap-2.5 rounded-full border border-hair-2 bg-panel-2 py-1 pl-1.5 pr-3 text-[13px] font-semibold text-chalk transition-colors hover:border-white/20"
    >
      <span className="switch" data-on={checked} aria-hidden="true" />
      {label}
      {chip}
    </button>
  );
}

interface ChipProps {
  children: ReactNode;
  tone?: 'plain' | 'gain' | 'loss' | 'accent';
  className?: string;
}

const CHIP_TONE: Record<NonNullable<ChipProps['tone']>, string> = {
  plain: 'text-chalk',
  gain: 'text-gain border-[rgba(46,160,117,.35)]! bg-[rgba(46,160,117,.12)]!',
  loss: 'text-loss border-[rgba(201,74,74,.35)]! bg-[rgba(201,74,74,.12)]!',
  accent: 'text-chalk border-white/20! bg-panel-3!',
};

/** A compact rounded badge for a metric, position, or verdict. */
export function Chip({ children, tone = 'plain', className = '' }: ChipProps): ReactElement {
  return <span className={`chip-pill tabular ${CHIP_TONE[tone]} ${className}`}>{children}</span>;
}

interface FigureProps {
  label: string;
  value: string;
  /** Small print after the value, such as a margin of error. */
  note?: string;
  tone?: 'plain' | 'gain' | 'loss';
  size?: 'md' | 'sm';
  /** An on-demand explanation shown after the label. */
  help?: ReactNode;
}

/** A tabular metric with its uppercase label above it. */
export function Figure({ label, value, note, tone = 'plain', size = 'md', help }: FigureProps): ReactElement {
  const colour = tone === 'gain' ? 'text-gain' : tone === 'loss' ? 'text-loss' : 'text-chalk';
  return (
    <div className="min-w-0">
      <dt className="label flex items-center gap-0.5">
        {label}
        {help}
      </dt>
      <dd
        className={`${colour} ${size === 'md' ? 'mt-2 text-[28px]' : 'mt-1.5 text-[22px]'} tabular whitespace-nowrap font-semibold leading-none tracking-[-0.02em]`}
      >
        {value}
        {note !== undefined && <span className="ml-1.5 text-[13px] font-medium text-chalk-mute">{note}</span>}
      </dd>
    </div>
  );
}

interface FeltSceneProps {
  children: ReactNode;
  className?: string;
}

/** A framed matte forest-slate felt surface for drills and equity calculation. */
export function FeltScene({ children, className = '' }: FeltSceneProps): ReactElement {
  return (
    <div className={`felt-inset ${className}`}>
      <div className="felt-inset-cloth h-full">{children}</div>
    </div>
  );
}

/** Tables on panels: hairline rows, uppercase headers, right-aligned tabular numbers. */
export const TABLE = {
  table: 'w-full border-collapse text-left text-[14px]',
  head: 'label pb-2.5 font-semibold',
  headNumber: 'label pb-2.5 pl-4 text-right font-semibold',
  row: 'border-t border-hair transition-colors hover:bg-white/[.02]',
  cell: 'py-2.5 pr-4',
  number: 'tabular py-2.5 pl-4 text-right',
} as const;
