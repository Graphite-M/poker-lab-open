import type { Rng } from '../core/cards';
import { BOTS, decide, handStrength, multiwayHandStrength, styleBot } from './bots';
import type { DecisionView, PlayerAction } from './engine';

export type OpenAgentVersion = 'r14' | 'r15' | 'r16';
export type BetResponse = 'fold' | 'call' | 'raise';

export interface OpenAgentObservation {
  /** Public price faced, expressed as the call amount divided by the pot before that bet. */
  priceToPot: number;
  street: 'preflop' | 'flop' | 'turn' | 'river';
  response: BetResponse;
}

interface NetworkState {
  inputWeights: number[][];
  hiddenBias: number[];
  outputWeights: number[][];
  outputBias: number[];
}

export interface OpenAgentMemory {
  version: OpenAgentVersion;
  observations: OpenAgentObservation[];
  network: NetworkState | null;
}

export interface ResponseEstimate {
  fold: number;
  call: number;
  raise: number;
}

export interface OpenAgentDecisionAudit {
  actualAction: { type: 'bet'; to: number };
  emptyMemoryAction: { type: 'bet'; to: number };
}

const OUTCOMES: readonly BetResponse[] = ['fold', 'call', 'raise'];
const STREET_NUMBER: Record<OpenAgentObservation['street'], number> = {
  preflop: 0,
  flop: 1 / 3,
  turn: 2 / 3,
  river: 1,
};
const PRIOR_R14 = [0.28, 0.62, 0.1] as const;
const PRIOR_R16 = [0.3, 0.62, 0.08] as const;
const MAX_OBSERVATIONS = 512;
const R16_MIN_EFFECTIVE_OBSERVATIONS = 10;
const R16_MULTIWAY_STYLE = styleBot({
  ...BOTS.solid.profile,
  callMargin: 0.300,
  valueThreshold: 0.40,
});

function makeNetwork(): NetworkState {
  return {
    inputWeights: [
      [0.75, 0.2, 0.1],
      [-0.55, 0.15, 0.2],
      [0.15, 0.45, -0.35],
      [-0.1, -0.4, 0.3],
    ],
    hiddenBias: [0.15, 0.2, 0.1, 0.05],
    outputWeights: [
      [0.65, -0.15, 0.2, 0.05],
      [-0.35, 0.15, -0.1, 0.1],
      [-0.3, 0.1, -0.1, -0.15],
    ],
    outputBias: [0.1, 0.1, -0.3],
  };
}

export function createOpenAgentMemory(version: OpenAgentVersion): OpenAgentMemory {
  return { version, observations: [], network: version === 'r15' ? makeNetwork() : null };
}

function safePrice(value: number): number {
  return Math.min(4, Math.max(0.05, value));
}

/**
 * Adds one response to a public offer. `viewBefore` may include the acting player's hole cards,
 * but this update intentionally reads only the public price and street.
 */
export function observeOpenAgentAction(
  memory: OpenAgentMemory,
  viewBefore: DecisionView,
  action: PlayerAction,
  offer?: { priceToPot: number; raiseAvailable: boolean },
): void {
  if (viewBefore.toCall <= 0 || (action.type !== 'fold' && action.type !== 'call' && action.type !== 'raise')) return;
  if (!(offer?.raiseAvailable ?? viewBefore.legal.canRaise)) return;

  const publicPotBeforeCall = Math.max(viewBefore.pot - viewBefore.toCall, viewBefore.bigBlind);
  const observedPrice = offer?.priceToPot ?? viewBefore.toCall / publicPotBeforeCall;
  if (!Number.isFinite(observedPrice) || observedPrice <= 0) return;
  const priceToPot = safePrice(observedPrice);
  memory.observations.push({ priceToPot, street: viewBefore.street, response: action.type });
  if (memory.observations.length > MAX_OBSERVATIONS) memory.observations.shift();

  if (memory.version === 'r15' && memory.network !== null) trainNetwork(memory.network, memory.observations.at(-1) as OpenAgentObservation);
}

function normalizedFeatures(observation: Pick<OpenAgentObservation, 'priceToPot' | 'street'>): number[] {
  const logPrice = Math.log2(safePrice(observation.priceToPot));
  return [Math.max(-1, Math.min(1, logPrice / 2)), STREET_NUMBER[observation.street], 1];
}

function softmax(values: readonly number[]): number[] {
  const maximum = Math.max(...values);
  const exponents = values.map((value) => Math.exp(value - maximum));
  const sum = exponents.reduce((total, value) => total + value, 0);
  return exponents.map((value) => value / sum);
}

function forward(network: NetworkState, features: readonly number[]): { hidden: number[]; probabilities: number[] } {
  const hidden = network.inputWeights.map((weights, index) =>
    Math.tanh((network.hiddenBias[index] as number) + weights.reduce((sum, weight, feature) => sum + weight * (features[feature] as number), 0)),
  );
  const logits = network.outputWeights.map((weights, index) =>
    (network.outputBias[index] as number) + weights.reduce((sum, weight, unit) => sum + weight * (hidden[unit] as number), 0),
  );
  return { hidden, probabilities: softmax(logits) };
}

function trainNetwork(network: NetworkState, observation: OpenAgentObservation): void {
  const features = normalizedFeatures(observation);
  const { hidden, probabilities } = forward(network, features);
  const target = OUTCOMES.indexOf(observation.response);
  const learningRate = 0.035;
  const outputGradient = probabilities.map((probability, index) => probability - (index === target ? 1 : 0));
  const hiddenGradient = hidden.map((activation, unit) =>
    network.outputWeights.reduce((sum, weights, outcome) => sum + (weights[unit] as number) * (outputGradient[outcome] as number), 0) * (1 - activation * activation),
  );

  network.outputWeights.forEach((weights, outcome) => {
    weights.forEach((weight, unit) => {
      weights[unit] = weight - learningRate * (outputGradient[outcome] as number) * (hidden[unit] as number);
    });
    network.outputBias[outcome] = (network.outputBias[outcome] as number) - learningRate * (outputGradient[outcome] as number);
  });

  network.inputWeights.forEach((weights, unit) => {
    weights.forEach((weight, feature) => {
      weights[feature] = weight - learningRate * (hiddenGradient[unit] as number) * (features[feature] as number);
    });
    network.hiddenBias[unit] = (network.hiddenBias[unit] as number) - learningRate * (hiddenGradient[unit] as number);
  });
}

function normalizeCounts(counts: readonly number[]): ResponseEstimate {
  const total = counts.reduce((sum, value) => sum + value, 0);
  return { fold: (counts[0] as number) / total, call: (counts[1] as number) / total, raise: (counts[2] as number) / total };
}

function weightedCounts(
  observations: readonly OpenAgentObservation[],
  priceToPot: number,
  street: OpenAgentObservation['street'],
  distanceRate: number,
): { counts: number[]; effective: number } {
  const counts = [0, 0, 0];
  const candidateLogPrice = Math.log2(safePrice(priceToPot));
  let effective = 0;
  for (const observation of observations) {
    const distance = Math.abs(candidateLogPrice - Math.log2(safePrice(observation.priceToPot)));
    const weight = Math.exp(-distanceRate * distance) * (observation.street === street ? 1 : 0.55);
    effective += weight;
    const outcome = OUTCOMES.indexOf(observation.response);
    counts[outcome] = (counts[outcome] as number) + weight;
  }
  return { counts, effective };
}

function addPrior(observed: readonly number[], prior: readonly number[], concentration: number): number[] {
  return observed.map((value, index) => value + (prior[index] as number) * concentration);
}

function estimateR14(memory: OpenAgentMemory, priceToPot: number, street: OpenAgentObservation['street']): ResponseEstimate {
  const local = weightedCounts(memory.observations, priceToPot, street, 1.7);
  return normalizeCounts(addPrior(local.counts, PRIOR_R14, 5));
}

function estimateR16(memory: OpenAgentMemory, priceToPot: number, street: OpenAgentObservation['street']): ResponseEstimate {
  const prior = normalizeCounts(PRIOR_R16);
  const local = weightedCounts(memory.observations, priceToPot, street, 3.2);
  if (local.effective < R16_MIN_EFFECTIVE_OBSERVATIONS) return prior;

  const posterior = normalizeCounts(addPrior(local.counts, PRIOR_R16, 24));
  const confidence = local.effective / (local.effective + 36);
  return {
    fold: prior.fold + confidence * (posterior.fold - prior.fold),
    call: prior.call + confidence * (posterior.call - prior.call),
    raise: prior.raise + confidence * (posterior.raise - prior.raise),
  };
}

export function predictOpenAgentResponse(
  memory: OpenAgentMemory,
  priceToPot: number,
  street: OpenAgentObservation['street'],
): ResponseEstimate {
  const safeObservation = { priceToPot: safePrice(priceToPot), street };
  if (memory.version === 'r14') return estimateR14(memory, priceToPot, street);
  if (memory.version === 'r16') return estimateR16(memory, priceToPot, street);
  const network = memory.network ?? makeNetwork();
  const probabilities = forward(network, normalizedFeatures(safeObservation)).probabilities;
  return { fold: probabilities[0] as number, call: probabilities[1] as number, raise: probabilities[2] as number };
}

function betSizes(view: DecisionView, base: PlayerAction): number[] {
  if (!view.legal.canRaise || view.pot <= 0) return [];
  const clamp = (value: number): number => Math.min(view.legal.maxRaiseTo, Math.max(view.legal.minRaiseTo, Math.round(value)));
  const sizes = [base.to ?? 0, 0.33 * view.pot, 0.5 * view.pot, 0.75 * view.pot, view.pot];
  return [...new Set(sizes.map(clamp))];
}

function chooseOpeningBetSize(
  view: DecisionView,
  baseline: PlayerAction,
  equity: number,
  memory: OpenAgentMemory,
): { type: 'bet'; to: number } {
  let best = baseline.to ?? 0;
  let bestValue = Number.NEGATIVE_INFINITY;
  for (const target of betSizes(view, baseline)) {
    const bet = target - view.streetBet;
    if (bet <= 0) continue;
    const response = predictOpenAgentResponse(memory, bet / Math.max(1, view.pot), view.street);
    const calledValue = equity * (view.pot + 2 * bet) - bet;
    const value = response.fold * view.pot + response.call * calledValue - response.raise * bet;
    if (value > bestValue) {
      best = target;
      bestValue = value;
    }
  }
  return { type: 'bet', to: best };
}

/** Uses the public response model to choose a post-flop opening bet size. */
export function decideOpenAgent(
  version: OpenAgentVersion,
  view: DecisionView,
  rng: Rng,
  memory: OpenAgentMemory,
  onAudit?: (audit: OpenAgentDecisionAudit) => void,
): PlayerAction {
  if (memory.version !== version) throw new Error('The selected agent and its memory do not match');
  const multiway = version === 'r16' && view.street !== 'preflop' && view.opponents > 1;
  const estimateStrength = multiway ? multiwayHandStrength : handStrength;
  const baseline = decide(multiway ? R16_MULTIWAY_STYLE : BOTS.solid, view, rng, estimateStrength);
  if (
    view.street === 'preflop' || view.currentBet !== 0 ||
    (baseline.type !== 'bet' && baseline.type !== 'raise') || baseline.to === undefined || !view.legal.canRaise
  ) return baseline;

  const equity = estimateStrength(view, rng);
  const actualAction = chooseOpeningBetSize(view, baseline, equity, memory);
  if (onAudit !== undefined) {
    const emptyMemory = createOpenAgentMemory(version);
    const emptyMemoryAction = chooseOpeningBetSize(view, baseline, equity, emptyMemory);
    onAudit({ actualAction, emptyMemoryAction });
  }
  return actualAction;
}
