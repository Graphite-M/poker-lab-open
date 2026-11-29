/** Data supplied by the local hand facts for one possible river-price exercise. */
export interface RiverPriceInput {
  potBeforeBetChips: number;
  winChancePct: number;
  minBetChips: number;
  maxBetChips: number;
  effectiveStackChips: number;
  recordedBetChips: number;
  /** Smallest whole-chip display increment that maps to a legal table chip amount. */
  betStepChips: number;
}

export interface RiverPriceInterval {
  minChips: number;
  maxChips: number;
  stepChips: number;
}

export interface RiverPriceRanges {
  breakEvenCallChips: number;
  /** Legal alternate bets where calling stays positive after whole-percent rounding uncertainty. */
  callRanges: RiverPriceInterval[];
  /** Legal alternate bets where folding stays positive after whole-percent rounding uncertainty. */
  foldRanges: RiverPriceInterval[];
  /** Number of legal, safe alternate prices after excluding the recorded bet. */
  alternativeBetCount: number;
}

export interface RiverPriceScenario extends RiverPriceInput, RiverPriceRanges {
  /** A stable local price for older model replies and deterministic fallback. */
  defaultBetChips: number;
}

export interface RiverPriceSolution {
  betChips: number;
  callValueChips: number;
  correctAction: 'call' | 'fold';
}

const ROUNDING_HALF_PERCENT = 0.5;
const MIN_VALUE_MARGIN_CHIPS = 1;
const EPSILON = 1e-9;

/** The river call's net value relative to folding, if the remaining hand reaches showdown. */
export function riverCallValueChips(potBeforeBetChips: number, callAmountChips: number, winChancePct: number): number {
  const share = Math.round(winChancePct) / 100;
  return share * (potBeforeBetChips + 2 * callAmountChips) - callAmountChips;
}

/** The call amount that makes the river decision break even against the displayed whole-percent share. */
export function riverBreakEvenCallAmountChips(potBeforeBetChips: number, winChancePct: number): number | null {
  const share = Math.round(winChancePct) / 100;
  if (!Number.isFinite(potBeforeBetChips) || potBeforeBetChips <= 0 || share <= 0 || share >= 0.5) return null;
  return Math.round((share * potBeforeBetChips / (1 - 2 * share)) * 10) / 10;
}

/** Integer chip-display increment whose values map to whole table chips for a whole-number blind. */
export function riverPriceBetStep(bigBlind: number): number | null {
  if (!Number.isSafeInteger(bigBlind) || bigBlind <= 0) return null;
  let left = bigBlind;
  let right = 10;
  while (right !== 0) [left, right] = [right, left % right];
  return 10 / left;
}

function floorToStep(value: number, step: number): number {
  return Math.floor(value / step + EPSILON) * step;
}

function ceilToStep(value: number, step: number): number {
  return Math.ceil(value / step - EPSILON) * step;
}

function validInput(input: RiverPriceInput): boolean {
  return (
    Number.isFinite(input.potBeforeBetChips) && input.potBeforeBetChips > 0 &&
    Number.isSafeInteger(input.winChancePct) && input.winChancePct > 0 && input.winChancePct < 45 &&
    Number.isSafeInteger(input.minBetChips) && input.minBetChips > 0 &&
    Number.isSafeInteger(input.maxBetChips) && input.maxBetChips >= input.minBetChips &&
    Number.isFinite(input.effectiveStackChips) && input.effectiveStackChips >= input.minBetChips &&
    Number.isFinite(input.recordedBetChips) && input.recordedBetChips > 0 &&
    Number.isSafeInteger(input.betStepChips) && input.betStepChips > 0
  );
}

function removeRecordedPrice(interval: RiverPriceInterval, recordedBetChips: number): RiverPriceInterval[] {
  const onStep = Math.abs(recordedBetChips / interval.stepChips - Math.round(recordedBetChips / interval.stepChips)) < EPSILON;
  if (!onStep || recordedBetChips < interval.minChips || recordedBetChips > interval.maxChips) return [interval];
  const result: RiverPriceInterval[] = [];
  const beforeMax = recordedBetChips - interval.stepChips;
  const afterMin = recordedBetChips + interval.stepChips;
  if (beforeMax >= interval.minChips) result.push({ ...interval, maxChips: beforeMax });
  if (afterMin <= interval.maxChips) result.push({ ...interval, minChips: afterMin });
  return result;
}

function intervalCount(interval: RiverPriceInterval): number {
  return Math.floor((interval.maxChips - interval.minChips) / interval.stepChips + EPSILON) + 1;
}

function safeIntervals(input: RiverPriceInput): Omit<RiverPriceRanges, 'breakEvenCallChips'> | null {
  if (!validInput(input)) return null;
  const { potBeforeBetChips: pot, winChancePct, minBetChips, maxBetChips, effectiveStackChips, recordedBetChips, betStepChips: step } = input;
  const minLegal = ceilToStep(minBetChips, step);
  const maxLegal = floorToStep(Math.min(maxBetChips, effectiveStackChips), step);
  if (minLegal > maxLegal) return null;

  const center = Math.round(winChancePct) / 100;
  const lowerShare = Math.max(0, center - ROUNDING_HALF_PERCENT / 100);
  const upperShare = Math.min(0.5, center + ROUNDING_HALF_PERCENT / 100);
  const callCutoff = lowerShare <= 0 ? Number.NEGATIVE_INFINITY :
    (lowerShare * pot - MIN_VALUE_MARGIN_CHIPS) / (1 - 2 * lowerShare);
  const foldCutoff = upperShare >= 0.5 ? Number.POSITIVE_INFINITY :
    (upperShare * pot + MIN_VALUE_MARGIN_CHIPS) / (1 - 2 * upperShare);

  const callMax = Math.min(maxLegal, floorToStep(callCutoff, step));
  const foldMin = Math.max(minLegal, ceilToStep(foldCutoff, step));
  const rawCall: RiverPriceInterval[] = callMax >= minLegal
    ? [{ minChips: minLegal, maxChips: callMax, stepChips: step }]
    : [];
  const rawFold: RiverPriceInterval[] = foldMin <= maxLegal
    ? [{ minChips: foldMin, maxChips: maxLegal, stepChips: step }]
    : [];
  const callRanges = rawCall.flatMap((interval) => removeRecordedPrice(interval, recordedBetChips));
  const foldRanges = rawFold.flatMap((interval) => removeRecordedPrice(interval, recordedBetChips));
  const alternativeBetCount = [...callRanges, ...foldRanges].reduce((sum, interval) => sum + intervalCount(interval), 0);
  return { callRanges, foldRanges, alternativeBetCount };
}

/** Safe integer-price ranges that remain correct across the displayed share's rounding interval. */
export function riverPriceBetRanges(input: RiverPriceInput): RiverPriceRanges | null {
  const intervals = safeIntervals(input);
  if (intervals === null || intervals.alternativeBetCount === 0) return null;
  const breakEvenCallChips = riverBreakEvenCallAmountChips(input.potBeforeBetChips, input.winChancePct);
  if (breakEvenCallChips === null) return null;
  return { ...intervals, breakEvenCallChips };
}

function priceInRanges(price: number, ranges: readonly RiverPriceInterval[]): boolean {
  return ranges.some((range) =>
    price >= range.minChips && price <= range.maxChips &&
    Math.abs(price / range.stepChips - Math.round(price / range.stepChips)) < EPSILON,
  );
}

/** Locally validates a model-proposed integer price and computes its correct action and chip value. */
export function evaluateRiverPriceBet(input: RiverPriceInput, requestedBetChips: unknown): RiverPriceSolution | null {
  if (!Number.isSafeInteger(requestedBetChips)) return null;
  const betChips = requestedBetChips as number;
  const ranges = riverPriceBetRanges(input);
  if (ranges === null || Math.abs(betChips - input.recordedBetChips) < EPSILON) return null;
  const inCallRange = priceInRanges(betChips, ranges.callRanges);
  const inFoldRange = priceInRanges(betChips, ranges.foldRanges);
  if (!inCallRange && !inFoldRange) return null;
  const callValueChips = riverCallValueChips(input.potBeforeBetChips, betChips, input.winChancePct);
  return { betChips, callValueChips, correctAction: inCallRange ? 'call' : 'fold' };
}

/** One stable fallback price, selected from locally safe ranges; it never reads model output. */
export function defaultRiverPriceBet(ranges: RiverPriceRanges, seed: number): number | null {
  const choices = [ranges.callRanges.at(-1)?.maxChips, ranges.foldRanges[0]?.minChips]
    .filter((price): price is number => price !== undefined);
  if (choices.length === 0) return null;
  return choices[(seed >>> 0) % choices.length] ?? null;
}
