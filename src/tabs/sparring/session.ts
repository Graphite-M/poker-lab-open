import type { ClonedOpponentProfile } from '../../analysis/opponents';
import { replayHero, type HeroDecision } from '../../analysis/replay';
import { sessionRng } from '../../app/session';
import { createRng, type Card, type Rng } from '../../core/cards';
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
import { createR9Agent, type R9Agent } from '../../game/r9/agent';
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
const R9_TARGET_SEAT = HERO_SEAT;

export type Pace = 'slow' | 'fast';
const AGENT_DELAY_MS: Record<Pace, number> = { slow: 750, fast: 220 };
export type TablePhase = 'heroTurn' | 'agentTurn' | 'handFinished';

export type SeatAgentInput = ClonedOpponentProfile | SeatAgentConfig | StyleId | { style: StyleId; name?: string };

export interface SparringSessionOptions {
  seatAgents?: readonly SeatAgentConfig[];
  tableSize?: number;
  adaptiveEnabled?: boolean;
  persistSettings?: boolean;
  /** Test seams; production keeps independent per-seat learner and policy RNG streams. */
  r9AgentFactory?: (seat: number) => R9Agent;
  r9RandomForSeat?: (seat: number) => Rng;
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
}

export interface R9LearningSummary {
  learners: number;
  observations: number;
  decisions: number;
  eligible: number;
  changed: number;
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
  r9Learning: R9LearningSummary;
  pace: Pace;
  hintsEnabled: boolean;
  adaptiveEnabled: boolean;
  heroTendencies: HeroTendencies;
  adaptationSummary: AdaptationSummary;
  /** Present once the hand is over, until the next hand is dealt. */
  finishedHand: FinishedHand | null;
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function freshR9Random(): Rng {
  const seed = new Uint32Array(1);
  if (globalThis.crypto?.getRandomValues !== undefined) {
    globalThis.crypto.getRandomValues(seed);
  } else {
    seed[0] = (Date.now() ^ Math.floor(Math.random() * 0x1_0000_0000)) >>> 0;
  }
  return createRng(seed[0] ?? Date.now());
}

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
  private timer: ReturnType<typeof setTimeout> | undefined;
  private epoch = 0;
  private agentsState: SeatAgentConfig[];
  private tableSize: number;
  private nextTableSize: number;
  private adaptiveState: boolean;
  private paceState: Pace = 'slow';
  private hintsState = false;
  private readonly r9AgentFactory: (seat: number) => R9Agent;
  private readonly r9RandomForSeat: (seat: number) => Rng;
  private r9Agents: R9Agent[];
  private r9Randoms: Rng[];
  private skipR9FinishHandNumber: number | null = null;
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
    this.r9AgentFactory = options.r9AgentFactory ?? (() => createR9Agent());
    this.r9RandomForSeat = options.r9RandomForSeat ?? (() => freshR9Random());
    this.r9Agents = Array.from({ length: MAX_OPPONENTS }, (_, index) => this.r9AgentFactory(index + 1));
    this.r9Randoms = Array.from({ length: MAX_OPPONENTS }, (_, index) => this.r9RandomForSeat(index + 1));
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

  setTableSize(players: number): void {
    if (!validTableSize(players) || this.nextTableSize === players) return;
    this.nextTableSize = players;
    if (this.persistSettings) saveTableSize(players);
    this.publish();
  }

  /** Clears each preset seat's R9 learning state and independent policy RNG. */
  resetAgentLearning(): void {
    this.cancelTimer();
    this.epoch += 1;
    this.resetR9Agents();
    this.skipR9FinishHandNumber = this.hand.finished ? null : this.handNumber;
    this.publish();
    this.schedule();
  }

  setPace(pace: Pace): void {
    if (this.paceState === pace) return;
    this.cancelTimer();
    this.paceState = pace;
    this.publish();
    this.schedule();
  }

  setHintsEnabled(on: boolean): void {
    if (this.hintsState === on) return;
    this.hintsState = on;
    this.publish();
  }

  /** Plays the hero's action. Ignored when it is not the hero's turn. */
  act(action: PlayerAction): void {
    if (this.hand.finished || this.hand.toAct !== HERO_SEAT) return;
    this.apply(action);
  }

  nextHand(): void {
    if (!this.hand.finished) return;
    this.cancelTimer();
    this.epoch += 1;
    const sizeChanged = this.tableSize !== this.nextTableSize;
    this.tableSize = this.nextTableSize;
    if (sizeChanged) this.resetR9Agents();
    this.button = (this.button + 1) % this.tableSize;
    this.handNumber += 1;
    this.skipR9FinishHandNumber = null;
    this.review = [];
    this.finishedHand = null;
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
    if (this.hand.finished) this.resetR9Seat(seatIdx);
    if (this.persistSettings) saveSeatLineup(this.agentsState);
    this.redealForLineupChange();
  }

  /** Restores preset agents while keeping the selected size of the table. */
  resetLineup(): void {
    this.cancelTimer();
    this.epoch += 1;
    this.agentsState = defaultSeatLineup(MAX_OPPONENTS);
    if (this.persistSettings) saveSeatLineup(this.agentsState);
    this.redealForLineupChange(true);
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

  private redealForLineupChange(resetLearning = false): void {
    const abandonedHand = !this.hand.finished;
    const priorTableSize = this.tableSize;
    if (this.hand.finished) {
      this.tableSize = this.nextTableSize;
      this.button = (this.button + 1) % this.tableSize;
      this.handNumber += 1;
    }
    if (resetLearning || abandonedHand || this.tableSize !== priorTableSize) this.resetR9Agents();
    if (abandonedHand) this.skipR9FinishHandNumber = null;
    this.review = [];
    this.finishedHand = null;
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
        ...this.agentsState.slice(0, this.tableSize - 1).map((agent) => ({ name: this.playingSeatName(agent), stack })),
      ],
      button: this.button,
      smallBlind: SMALL_BLIND,
      bigBlind: BIG_BLIND,
      rng: this.rng,
    });
  }

  private playingSeatName(agent: SeatAgentConfig): string {
    return agent.name;
  }

  private resetR9Seat(seat: number): void {
    this.r9Agents[seat - 1] = this.r9AgentFactory(seat);
    this.r9Randoms[seat - 1] = this.r9RandomForSeat(seat);
  }

  private resetR9Agents(): void {
    for (let seat = 1; seat < this.tableSize; seat += 1) this.resetR9Seat(seat);
  }

  private r9LearningSummary(): R9LearningSummary {
    const metrics = this.agentsState.slice(0, this.tableSize - 1)
      .flatMap((config, index) => config.kind === 'preset' ? [this.r9Agents[index]?.metrics()] : [])
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined);
    return metrics.reduce<R9LearningSummary>((summary, metric) => ({
      learners: summary.learners + 1,
      observations: summary.observations + metric.publicObservations,
      decisions: summary.decisions + metric.decisions,
      eligible: summary.eligible + metric.r3Eligible,
      changed: summary.changed + metric.changedFromBase,
    }), { learners: 0, observations: 0, decisions: 0, eligible: 0, changed: 0 });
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
    }, AGENT_DELAY_MS[this.paceState]);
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
    const base = decide(createStyleAgent(effectiveProfile, styleId), view, this.rng);
    const learner = config.kind === 'preset' ? this.r9Agents[seat - 1] : undefined;
    let action = base;
    if (learner !== undefined) {
      const otherLiveSeats = this.hand.seats
        .map((opponent, index) => ({ opponent, index }))
        .filter(({ opponent, index }) => index !== seat && !opponent.folded);
      const nextSeat = otherLiveSeats.length === 1 && otherLiveSeats[0]?.index === R9_TARGET_SEAT
        ? R9_TARGET_SEAT
        : null;
      action = learner.choose(view, R9_TARGET_SEAT, nextSeat, base, (this.r9Randoms[seat - 1] ?? freshR9Random())());
    }
    this.apply(action);
  }

  private finalize(): void {
    if (this.finishedHand !== null) return;
    const playedAt = Date.now();
    const record = recordHand(this.hand, HERO_SEAT, `sp-${playedAt.toString(36)}-${String(this.handNumber)}`, playedAt);
    this.review = replayHero(record);
    this.sessionHands += 1;
    this.sessionNet += record.heroNet;
    this.tendenciesState = updateHeroTendencies(this.tendenciesState, record);
    const publicActions = this.hand.log.map((action) => ({ ...action }));
    if (this.skipR9FinishHandNumber !== this.handNumber) {
      for (let index = 0; index < this.tableSize - 1; index += 1) {
        if (this.agentsState[index]?.kind !== 'preset') continue;
        this.r9Agents[index]?.finish(publicActions, this.handNumber - 1, index + 1, R9_TARGET_SEAT, this.tableSize);
      }
    }
    this.finishedHand = {
      record,
      agentRead: this.adaptiveState
        ? { summary: summarizeAdaptation(this.tendenciesState, true), tendencies: { ...this.tendenciesState } }
        : null,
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
      r9Learning: this.r9LearningSummary(),
      pace: this.paceState,
      hintsEnabled: this.hintsState,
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
