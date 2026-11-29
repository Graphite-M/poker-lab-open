import { rankOf, suitOf, type Rng } from '../../src/core/cards';
import { estimateEquity } from '../../src/core/equity';
import type { DecisionView, PlayerAction } from '../../src/game/engine';

// Synthetic evaluation opponents. They do not use any of the four measured policies.
export type FieldStyle = 'selective' | 'caller' | 'pressure' | 'switch';
export const FIELD_STYLES: readonly FieldStyle[] = ['selective', 'caller', 'pressure', 'switch'];

interface Tendencies {
  enter: number;
  callBuffer: number;
  value: number;
  bluff: number;
  raise: number;
  fraction: number;
}

const PRESETS: Record<Exclude<FieldStyle, 'switch'>, Tendencies> = {
  selective: { enter: 0.54, callBuffer: 0.12, value: 0.64, bluff: 0.025, raise: 0.78, fraction: 0.55 },
  caller: { enter: 0.31, callBuffer: -0.08, value: 0.72, bluff: 0.012, raise: 0.88, fraction: 0.45 },
  pressure: { enter: 0.41, callBuffer: 0.04, value: 0.52, bluff: 0.16, raise: 0.66, fraction: 0.88 },
};

function increase(view: DecisionView, target: number): PlayerAction {
  return {
    type: view.currentBet === 0 ? 'bet' : 'raise',
    to: Math.min(view.legal.maxRaiseTo, Math.max(view.legal.minRaiseTo, Math.round(target))),
  };
}

function preflop(view: DecisionView, style: Tendencies, rng: Rng): PlayerAction {
  const [first, second] = view.hole;
  const high = Math.max(rankOf(first), rankOf(second));
  const low = Math.min(rankOf(first), rankOf(second));
  const paired = high === low;
  const suited = suitOf(first) === suitOf(second);
  const connected = high - low <= 2;
  const value = (0.65 * high + 0.35 * low) / 15 + (paired ? 0.30 : 0)
    + (suited ? 0.07 : 0) + (!paired && connected ? 0.04 : 0);
  const raisePressure = Math.max(0, Math.log2(Math.max(1, view.currentBet / view.bigBlind)));
  const opening = view.currentBet <= view.bigBlind;
  if (view.legal.canRaise && (value > style.raise + 0.065 * raisePressure ||
      (opening && value > style.enter && rng() < style.bluff))) {
    return increase(view, opening ? 3 * view.bigBlind : 2.7 * view.currentBet);
  }
  if (view.legal.canCheck) return { type: 'check' };
  return { type: value >= style.enter + 0.11 * raisePressure ? 'call' : 'fold' };
}

export function fieldAction(view: DecisionView, rng: Rng, profile: FieldStyle, handIndex: number): PlayerAction {
  const style = PRESETS[profile === 'switch' ? (handIndex < 300 ? 'caller' : 'pressure') : profile];
  if (view.street === 'preflop') return preflop(view, style, rng);

  // Draw all opponents together. Only this seat's cards and the current public board are known.
  const equity = estimateEquity({
    hero: view.hole, board: view.board, knownOpponents: [], randomOpponents: view.opponents,
    iterations: 24, rng,
  }).equity;
  const bet = Math.max(view.bigBlind, style.fraction * view.pot);
  if (view.legal.canCheck) {
    if (view.legal.canRaise && (equity >= style.value || rng() < style.bluff)) {
      return increase(view, view.streetBet + bet);
    }
    return { type: 'check' };
  }
  const price = view.legal.callAmount / (view.pot + view.legal.callAmount);
  if (view.legal.canRaise && (equity >= Math.max(style.raise, price + 0.30)
      || rng() < style.bluff * 0.2)) {
    return increase(view, view.currentBet + bet);
  }
  return { type: equity >= price + style.callBuffer ? 'call' : 'fold' };
}
