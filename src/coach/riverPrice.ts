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
