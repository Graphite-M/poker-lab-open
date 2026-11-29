import type { ClonedOpponentProfile } from '../../analysis/opponents';
import { replayHero, type HeroDecision } from '../../analysis/replay';
import { sessionRng } from '../../app/session';
import type { Card, Rng } from '../../core/cards';
import type { PositionGroup } from '../../core/positions';
import {
  adaptProfileToHero,
  createHeroTendencies,
  createStyleAgent,
  summarizeAdaptation,
  updateHeroTendencies,
  type AdaptationContext,
  type AdaptationSummary,
  type HeroTendencies,
} from '../../game/adaptive';
import { BOTS, decide, type StyleId, type StyleProfile } from '../../game/bots';
import {
  createOpenAgentMemory,
  decideOpenAgent,
  type OpenAgentDecisionAudit,
  observeOpenAgentAction,
  type OpenAgentMemory,
  type OpenAgentVersion,
} from '../../game/juryAgents';
import { Hand, type ActionType, type DecisionView, type PlayerAction, type Street } from '../../game/engine';
import { recordHand, type HandRecord } from '../../game/record';
import { saveHands } from '../../storage/handStore';
import {
  cloneSeatAgent,
  DEFAULT_TABLE_SIZE,
  defaultSeatLineup,
  loadAdaptiveEnabled,
  loadSeatLineup,
  loadTableSize,
  MAX_OPPONENTS,
  saveAdaptiveEnabled,
  saveSeatLineup,
  saveTableSize,
  validTableSize,
  type SeatAgentConfig,
} from '../../storage/opponentStore';
import { AGENT_NAME } from '../../text/en';

export { DEFAULT_SEAT_AGENTS, type SeatAgentConfig } from '../../storage/opponentStore';
export type { AdaptationSummary, HeroTendencies } from '../../game/adaptive';

export const HERO_SEAT = 0;
export const BIG_BLIND = 10;
const SMALL_BLIND = 5;
const STACK_BIG_BLINDS = 100;

export type Pace = 'slow' | 'fast';
const AGENT_DELAY_MS: Record<Pace, number> = { slow: 750, fast: 220 };
export type TableAgentPolicy = 'style' | OpenAgentVersion;
export const TABLE_AGENT_POLICY_OPTIONS: readonly { value: TableAgentPolicy; label: string; description: string }[] = [
  { value: 'style', label: 'Style', description: 'Each seat uses its assigned playing style. Adaptive lets the preset agents adjust to your play.' },
  { value: 'r14', label: 'R14 Open', description: 'Counts how often you fold, call or raise. Your responses to similar bet sizes count most.' },
  { value: 'r15', label: 'R15 Open', description: 'Trains a small neural network as you play. It uses the bet size and betting round to predict your response.' },
  { value: 'r16', label: 'R16 Open', description: 'Starts with a default prediction. Once it has seen enough responses to similar bets, it gradually gives your pattern more weight.' },
];

export type TablePhase = 'heroTurn' | 'agentTurn' | 'handFinished';

export type SeatAgentInput = ClonedOpponentProfile | SeatAgentConfig | StyleId | { style: StyleId; name?: string };

export interface SparringSessionOptions {
  seatAgents?: readonly SeatAgentConfig[];
  tableSize?: number;
  adaptiveEnabled?: boolean;
  persistSettings?: boolean;
  agentPolicy?: TableAgentPolicy;
}

export interface SeatView {
  name: string;
  position: PositionGroup;
  stack: number;
  streetBet: number;
  folded: boolean;
  allIn: boolean;
  /** Visible cards: always for the hero, for opponents only at showdown. */
  hole: [Card, Card] | null;
  isButton: boolean;
  isTurn: boolean;
  /** The seat's latest move on the current street. */
  lastAction: ActionType | null;
  /** Chips won or lost, once the hand is over. */
  net: number | null;
}

/** The hand that just ended, with how the agents read the player at that moment; input for the coach. */
export interface FinishedHand {
  record: HandRecord;
  agentRead: { summary: AdaptationSummary; tendencies: HeroTendencies } | null;
  openAgentBet: OpenAgentBetTrace | null;
}

export interface OpenAgentBetTrace {
  seatName: string;
  street: Exclude<Street, 'preflop'>;
  actualTo: number;
  emptyMemoryTo: number;
  publicObservations: number;
}

export interface TableView {
  handNumber: number;
  street: Street;
  board: readonly Card[];
  pot: number;
  seats: readonly SeatView[];
  phase: TablePhase;
  /** What the hero knows, present only while it is the hero's turn. */
  heroView: DecisionView | null;
  finished: boolean;
  wentToShowdown: boolean;
  heroNet: number | null;
  /** The hero's decisions compared with the strategy, filled once the hand is over. */
  review: readonly HeroDecision[];
  sessionHands: number;
  sessionNet: number;
  problem: string | null;
  seatAgents: readonly SeatAgentConfig[];
  nextTableSize: number;
  agentPolicy: TableAgentPolicy;
  pendingAgentPolicy: TableAgentPolicy | null;
  agentResponses: number;
  agentPolicyDecisions: number;
  adaptiveEnabled: boolean;
  heroTendencies: HeroTendencies;
  adaptationSummary: AdaptationSummary;
  /** Present once the hand is over, until the next hand is dealt. */
  finishedHand: FinishedHand | null;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function normalizeSeatAgent(input: SeatAgentInput): SeatAgentConfig {
  if (typeof input === 'string') {
    return { kind: 'preset', style: input, name: AGENT_NAME[input] };
  }
  if ('kind' in input) {
    return cloneSeatAgent(input);
  }
  if ('handsObserved' in input) {
    return {
      kind: 'twin',
      twinId: input.id,
      name: input.name,
      styleLabel: input.styleLabel,
      profile: { ...input.profile, enter: { ...input.profile.enter } },
      source: input.source,
    };
  }
  return {
    kind: 'preset',
    style: input.style,
    name: input.name ?? AGENT_NAME[input.style],
  };
}

function profileForSeat(config: SeatAgentConfig): StyleProfile {
  if (config.kind === 'twin') return config.profile;
  const preset = BOTS[config.style];
  return preset.kind === 'style' ? preset.profile : BOTS.solid.profile;
}

/**
 * The profile a seat plays with right now. Preset agents adapt to the player when adaptation is on;
 * a Style Twin always plays the profile it was built with.
 */
export function profileToPlay(
  config: SeatAgentConfig,
  adaptive: boolean,
  tendencies: HeroTendencies,
  context: AdaptationContext,
): StyleProfile {
  const base = profileForSeat(config);
  if (!adaptive || config.kind === 'twin') return base;
  return adaptProfileToHero(base, tendencies, context).effective;
}

/**
 * The sparring table as a small store outside React: it owns the live hand, moves the agents
 * on a timer, lets the preset agents adapt to the player's tendencies (Style Twins never adapt,
 * so they keep the style they were built from), and publishes an immutable view.
 */
export class SparringSession {
  private hand: Hand;
  private button = 0;
  private handNumber = 1;
  private sessionHands = 0;
  private sessionNet = 0;
  private problem: string | null = null;
  private review: HeroDecision[] = [];
  private finishedHand: FinishedHand | null = null;
  private delayMs = AGENT_DELAY_MS.slow;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private epoch = 0;
  private agentsState: SeatAgentConfig[];
  private tableSize: number;
  private nextTableSize: number;
  private adaptiveState: boolean;
  private policyState: TableAgentPolicy;
  private pendingPolicyState: TableAgentPolicy | null = null;
  private policyMemories: OpenAgentMemory[];
  private policyResponses: number[];
  private policyDecisions = 0;
  private handOpenAgentBet: OpenAgentBetTrace | null = null;
  private tendenciesState: HeroTendencies = createHeroTendencies();
  private view: TableView;
  private readonly persistSettings: boolean;
  private readonly listeners = new Set<() => void>();
  private readonly rng: Rng;
  private readonly persist: (record: HandRecord) => Promise<void>;

  constructor(
    rng: Rng,
    persist: (record: HandRecord) => Promise<void>,
    options: SparringSessionOptions = {},
  ) {
    this.rng = rng;
    this.persist = persist;
    this.persistSettings = options.persistSettings ?? false;
    this.tableSize = validTableSize(options.tableSize) ? options.tableSize : DEFAULT_TABLE_SIZE;
    this.nextTableSize = this.tableSize;
    this.agentsState = defaultSeatLineup(MAX_OPPONENTS);
    if (options.seatAgents && validTableSize(options.seatAgents.length + 1)) {
      options.seatAgents.forEach((agent, index) => { this.agentsState[index] = cloneSeatAgent(agent); });
    }
    this.adaptiveState = options.adaptiveEnabled ?? true;
    this.policyState = options.agentPolicy ?? 'r16';
    this.policyMemories = this.newPolicyMemories(this.policyState);
    this.policyResponses = Array(MAX_OPPONENTS).fill(0) as number[];
    this.hand = this.deal();
    this.view = this.buildView();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    this.schedule();
    return () => {
      this.listeners.delete(listener);
      // Nobody is watching: pause the agents until the table is shown again.
      if (this.listeners.size === 0) this.cancelTimer();
    };
  };

  readonly getView = (): TableView => this.view;

  get heroTendencies(): HeroTendencies {
    return this.view.heroTendencies;
  }

  get adaptationSummary(): AdaptationSummary {
    return this.view.adaptationSummary;
  }

  get seatAgents(): readonly SeatAgentConfig[] {
    return this.view.seatAgents;
  }

  get adaptiveEnabled(): boolean {
    return this.view.adaptiveEnabled;
  }

  get agentPolicy(): TableAgentPolicy {
    return this.view.agentPolicy;
  }

  /** Selects a table policy and starts fresh per-seat observations for that policy. */
  setAgentPolicy(policy: TableAgentPolicy): void {
    this.pendingPolicyState = policy === this.policyState ? null : policy;
    this.publish();
  }

  setTableSize(players: number): void {
    if (!validTableSize(players) || this.nextTableSize === players) return;
    this.nextTableSize = players;
    if (this.persistSettings) saveTableSize(players);
    this.publish();
  }

  /** Clears observations used by the selected open-agent policy. */
  resetAgentLearning(): void {
    this.cancelTimer();
    this.epoch += 1;
    this.policyMemories = this.newPolicyMemories(this.policyState);
    this.policyResponses = Array(MAX_OPPONENTS).fill(0) as number[];
    this.policyDecisions = 0;
    this.handOpenAgentBet = null;
    this.publish();
    this.schedule();
  }

  setPace(pace: Pace): void {
    this.delayMs = AGENT_DELAY_MS[pace];
  }

  /** Plays the hero's action. Ignored when it is not the hero's turn. */
  act(action: PlayerAction): void {
    if (this.hand.finished || this.hand.toAct !== HERO_SEAT) return;
    const heroView = this.hand.view();
    const offer = [...this.hand.log]
      .reverse()
      .find((entry) => entry.street === this.hand.street && (entry.type === 'bet' || entry.type === 'raise'));
    this.apply(action, () => {
      if (offer !== undefined) this.observePlayerResponse(action, heroView, offer.seat);
    });
  }

  nextHand(): void {
    if (!this.hand.finished) return;
    this.cancelTimer();
    this.epoch += 1;
    if (this.pendingPolicyState !== null) {
      this.policyState = this.pendingPolicyState;
      this.pendingPolicyState = null;
      this.policyMemories = this.newPolicyMemories(this.policyState);
      this.policyResponses = Array(MAX_OPPONENTS).fill(0) as number[];
      this.policyDecisions = 0;
    }
    this.tableSize = this.nextTableSize;
    this.button = (this.button + 1) % this.tableSize;
    this.handNumber += 1;
    this.review = [];
    this.finishedHand = null;
    this.handOpenAgentBet = null;
    this.hand = this.deal();
    this.publish();
    this.schedule();
  }

  /** Seats a Style Twin or a preset in an active opponent seat. */
  setSeatAgent(seatIdx: number, agent: SeatAgentInput): void {
    if (!Number.isInteger(seatIdx) || seatIdx < 1 || seatIdx >= this.tableSize) {
      throw new Error(`Opponent seat must be between 1 and ${String(this.tableSize - 1)}`);
    }
    this.cancelTimer();
    this.epoch += 1;
    this.agentsState[seatIdx - 1] = normalizeSeatAgent(agent);
    if (this.policyState !== 'style') {
      this.policyMemories[seatIdx - 1] = createOpenAgentMemory(this.policyState);
      this.policyResponses[seatIdx - 1] = 0;
    }
    if (this.persistSettings) saveSeatLineup(this.agentsState);
    this.redealForLineupChange();
  }

  /** Restores preset agents while keeping the selected size of the table. */
  resetLineup(): void {
    this.cancelTimer();
    this.epoch += 1;
    this.agentsState = defaultSeatLineup(MAX_OPPONENTS);
    this.policyMemories = this.newPolicyMemories(this.policyState);
    this.policyResponses = Array(MAX_OPPONENTS).fill(0) as number[];
    this.policyDecisions = 0;
    this.handOpenAgentBet = null;
    if (this.persistSettings) saveSeatLineup(this.agentsState);
    this.redealForLineupChange();
  }

  /** Toggles live online session adaptation across table agents without timer races. */
  setAdaptiveEnabled(on: boolean): void {
    this.cancelTimer();
    this.epoch += 1;
    this.adaptiveState = on;
    if (this.persistSettings) saveAdaptiveEnabled(on);
    this.publish();
    this.schedule();
  }

  /** Clears accumulated session adaptation reads on Hero back to baseline. */
  resetAdaptation(): void {
    this.cancelTimer();
    this.epoch += 1;
    this.tendenciesState = createHeroTendencies();
    this.publish();
    this.schedule();
  }

  private redealForLineupChange(): void {
    if (this.hand.finished) {
      this.tableSize = this.nextTableSize;
      this.button = (this.button + 1) % this.tableSize;
      this.handNumber += 1;
    }
    this.review = [];
    this.finishedHand = null;
    this.handOpenAgentBet = null;
    this.problem = null;
    this.hand = this.deal();
    this.publish();
    this.schedule();
  }

  private deal(): Hand {
    const stack = STACK_BIG_BLINDS * BIG_BLIND;
    return new Hand({
      seats: [
        { name: 'You', stack },
        ...this.agentsState.slice(0, this.tableSize - 1).map((agent, index) => ({ name: this.playingSeatName(agent, index), stack })),
      ],
      button: this.button,
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
      rng: this.rng,
    });
  }

  private playingSeatName(agent: SeatAgentConfig, index: number): string {
    if (this.policyState !== 'style' && agent.kind === 'preset') {
      return `R${this.policyState.slice(1)} Open ${String(index + 1)}`;
    }
    return agent.name;
  }

  private newPolicyMemories(policy: TableAgentPolicy): OpenAgentMemory[] {
    if (policy === 'style') return [];
    return Array.from({ length: MAX_OPPONENTS }, () => createOpenAgentMemory(policy));
  }

  private observePlayerResponse(action: PlayerAction, heroView: DecisionView, offerSeat: number): void {
    if (this.policyState === 'style' || heroView.toCall <= 0 || !heroView.legal.canRaise) return;
    if (!['fold', 'call', 'raise'].includes(action.type)) return;
    if (offerSeat === HERO_SEAT) return;
    const config = this.agentsState[offerSeat - 1];
    const memory = this.policyMemories[offerSeat - 1];
    if (config === undefined || config.kind === 'twin' || memory === undefined) return;

    const priceToPot = heroView.toCall / Math.max(heroView.pot - heroView.toCall, heroView.bigBlind);
    observeOpenAgentAction(memory, heroView, action, { priceToPot, raiseAvailable: heroView.legal.canRaise });
    this.policyResponses[offerSeat - 1] = (this.policyResponses[offerSeat - 1] ?? 0) + 1;
  }

  private apply(action: PlayerAction, afterApplied?: () => void): void {
    try {
      this.hand.act(action);
      this.problem = null;
      afterApplied?.();
      if (this.hand.finished) this.finalize();
    } catch (error) {
      this.problem = `Illegal move: ${reasonOf(error)}`;
    }
    this.publish();
    this.schedule();
  }

  private cancelTimer(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(): void {
    this.cancelTimer();
    const seat = this.hand.toAct;
    if (this.listeners.size === 0 || this.hand.finished || seat === null || seat === HERO_SEAT) return;
    const expectedEpoch = this.epoch;
    this.timer = setTimeout(() => {
      if (this.epoch === expectedEpoch) this.moveAgent();
    }, this.delayMs);
  }

  private moveAgent(): void {
    this.timer = undefined;
    const seat = this.hand.toAct;
    if (this.hand.finished || seat === null) return;
    const config = this.agentsState[seat - 1];
    if (config === undefined) return;
    const view = this.hand.view();
    const heroSeat = this.hand.seats[HERO_SEAT];
    const effectiveProfile = profileToPlay(config, this.adaptiveState, this.tendenciesState, {
      heroInPot: !heroSeat.folded,
      street: view.street,
      canCheck: view.legal.canCheck,
      opponents: view.opponents,
      situation: view.situation,
      heroInBlinds: heroSeat.position === 'sb' || heroSeat.position === 'bb',
    });
    const styleId: StyleId = config.kind === 'preset' ? config.style : 'solid';
    const memory = this.policyMemories[seat - 1];
    const heroCanRespond = !heroSeat.folded && !heroSeat.allIn && heroSeat.stack > 0;
    let action: PlayerAction;
    if (this.policyState !== 'style' && config.kind === 'preset') {
      if (heroCanRespond && memory !== undefined) {
        this.policyDecisions += 1;
        const audits: OpenAgentDecisionAudit[] = [];
        action = decideOpenAgent(this.policyState, view, this.rng, memory, (nextAudit) => {
          audits.push(nextAudit);
        });
        const audit = audits[0];
        if (action.type === 'bet' && view.currentBet === 0 && audit !== undefined) {
          const actualTo = action.to;
          const emptyMemoryTo = audit.emptyMemoryAction.to;
          const street = view.street;
          const seatName = this.hand.seats[seat]?.name;
          if (actualTo !== undefined && emptyMemoryTo !== undefined && street !== 'preflop' && seatName !== undefined) {
            this.handOpenAgentBet = {
              seatName,
              street,
              actualTo,
              emptyMemoryTo,
              publicObservations: this.policyResponses[seat - 1] ?? 0,
            };
          }
        }
      } else {
        action = decide(BOTS.solid, view, this.rng);
      }
    } else {
      action = decide(createStyleAgent(effectiveProfile, styleId), view, this.rng);
    }
    this.apply(action);
  }

  private finalize(): void {
    const playedAt = Date.now();
    const record = recordHand(this.hand, HERO_SEAT, `sp-${playedAt.toString(36)}-${String(this.handNumber)}`, playedAt);
    this.review = replayHero(record);
    this.sessionHands += 1;
    this.sessionNet += record.heroNet;
    this.tendenciesState = updateHeroTendencies(this.tendenciesState, record);
    this.finishedHand = {
      record,
      agentRead: this.adaptiveState && this.policyState === 'style'
        ? { summary: summarizeAdaptation(this.tendenciesState, true), tendencies: { ...this.tendenciesState } }
        : null,
      openAgentBet: this.handOpenAgentBet,
    };
    this.persist(record).catch((error: unknown) => {
      this.problem = `Could not save hand: ${reasonOf(error)}`;
      this.publish();
    });
  }

  private publish(): void {
    this.view = this.buildView();
    for (const listener of this.listeners) listener();
  }

  private buildView(): TableView {
    const hand = this.hand;
    const lastActions = new Map<number, ActionType>();
    for (const action of hand.log) {
      if (action.type !== 'post' && action.street === hand.street) lastActions.set(action.seat, action.type);
    }
    const phase: TablePhase = hand.finished
      ? 'handFinished'
      : hand.toAct === HERO_SEAT
        ? 'heroTurn'
        : 'agentTurn';

    // Once the hand is over, an uncalled bet returns to its owner and is not part of the pot.
    const contributions = hand.seats.map((seat) => seat.totalBet).sort((a, b) => b - a);
    const returned = hand.finished ? (contributions[0] ?? 0) - (contributions[1] ?? 0) : 0;

    return {
      handNumber: this.handNumber,
      street: hand.street,
      board: [...hand.board],
      pot: hand.potTotal() - returned,
      seats: hand.seats.map((seat, index) => {
        const shown = index === HERO_SEAT || (hand.finished && hand.wentToShowdown && !seat.folded);
        return {
          name: seat.name,
          position: seat.position,
          stack: seat.stack,
          streetBet: seat.streetBet,
          folded: seat.folded,
          allIn: seat.allIn,
          hole: shown ? [seat.hole[0], seat.hole[1]] : null,
          isButton: index === hand.button,
          isTurn: !hand.finished && hand.toAct === index,
          lastAction: seat.folded ? 'fold' : (lastActions.get(index) ?? null),
          net: hand.finished ? hand.net(index) : null,
        };
      }),
      phase,
      heroView: phase === 'heroTurn' ? hand.view() : null,
      finished: hand.finished,
      wentToShowdown: hand.wentToShowdown,
      heroNet: hand.finished ? hand.net(HERO_SEAT) : null,
      review: this.review,
      sessionHands: this.sessionHands,
      sessionNet: this.sessionNet,
      problem: this.problem,
      seatAgents: this.agentsState.slice(0, this.tableSize - 1).map(cloneSeatAgent),
      nextTableSize: this.nextTableSize,
      agentPolicy: this.policyState,
      pendingAgentPolicy: this.pendingPolicyState,
      agentResponses: this.policyResponses.slice(0, this.tableSize - 1).reduce((sum, value) => sum + value, 0),
      agentPolicyDecisions: this.policyDecisions,
      adaptiveEnabled: this.adaptiveState,
      heroTendencies: { ...this.tendenciesState },
      adaptationSummary: summarizeAdaptation(this.tendenciesState, this.adaptiveState),
      finishedHand: this.finishedHand,
    };
  }
}

/** One table for the whole visit, so a hand survives switching to another section and back. */
export const sparring = new SparringSession(sessionRng, (record) => saveHands([record]), {
  seatAgents: loadSeatLineup(),
  tableSize: loadTableSize(),
  adaptiveEnabled: loadAdaptiveEnabled(),
  persistSettings: true,
});
