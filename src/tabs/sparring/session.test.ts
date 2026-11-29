import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_POKERSTARS_PACKS, cloneOpponentsFromPokerStars } from '../../analysis/opponents';
import { createRng } from '../../core/cards';
import type { HandRecord } from '../../game/record';
import { BOTS } from '../../game/bots';
import {
  DEFAULT_SEAT_AGENTS,
  HERO_SEAT,
  SparringSession,
  profileToPlay,
  type SparringSessionOptions,
  type SeatAgentConfig,
  type TableView,
} from './session';
import { createR9Agent, type R9Agent, type R9Trace } from '../../game/r9/agent';

const STEP_MS = 800;
const MAX_STEPS = 400;

function newSession(
  seed = 1,
  persist: (record: HandRecord) => Promise<void> = () => Promise.resolve(),
  options: SparringSessionOptions = {},
): SparringSession {
  return new SparringSession(createRng(seed), persist, {
    ...options,
    r9RandomForSeat: options.r9RandomForSeat ?? ((seat) => createRng(seed ^ Math.imul(seat, 0x9e3779b1))),
  });
}

/** Lets the bot timer run until the view satisfies the condition. */
function runUntil(session: SparringSession, done: (view: TableView) => boolean): TableView {
  for (let step = 0; step < MAX_STEPS && !done(session.getView()); step += 1) vi.advanceTimersByTime(STEP_MS);
  const view = session.getView();
  if (!done(view)) throw new Error('The table never reached the expected state');
  return view;
}

const heroTurnOrOver = (view: TableView): boolean => view.heroView !== null || view.finished;

/** Plays hands, folding or checking as the hero, until one ends after the hero had a decision. */
function playHandWithHeroDecision(session: SparringSession): TableView {
  for (let hand = 0; hand < 50; hand += 1) {
    let decided = false;
    let view = runUntil(session, heroTurnOrOver);
    while (!view.finished) {
      decided = true;
      session.act(view.heroView?.legal.canCheck === true ? { type: 'check' } : { type: 'fold' });
      view = runUntil(session, heroTurnOrOver);
    }
    if (decided) return view;
    session.nextHand();
  }
  throw new Error('The hero never had a decision');
}

describe('SparringSession', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the bots still while nobody is watching', () => {
    const session = newSession();
    const before = session.getView();
    vi.advanceTimersByTime(STEP_MS * 20);
    expect(session.getView()).toBe(before);
    expect(before.pot).toBe(15);
  });

  it('finishes the six-player hand before changing size, retains seat assignments, and deals at every supported size', () => {
    const records: HandRecord[] = [];
    const session = newSession(731944, (record) => { records.push(record); return Promise.resolve(); });
    const unsubscribe = session.subscribe(() => undefined);
    expect(session.getView().seats).toHaveLength(6);
    session.setSeatAgent(5, { style: 'rock', name: 'Reserved seat' });
    for (const players of [2, 9, 3, 8, 4, 7, 5, 6]) {
      const before = session.getView();
      session.setTableSize(players);
      const pending = session.getView();
      expect(pending.seats).toEqual(before.seats);
      expect(pending.pot).toBe(before.pot);
      expect(pending.nextTableSize).toBe(players);
      let round = runUntil(session, heroTurnOrOver);
      while (!round.finished) {
        session.act(round.heroView?.legal.canCheck === true ? { type: 'check' } : { type: 'call' });
        round = runUntil(session, heroTurnOrOver);
      }
      expect(records.at(-1)?.seats).toHaveLength(before.seats.length);
      expect(records.at(-1)?.nets?.reduce((sum, net) => sum + net, 0)).toBe(0);
      session.nextHand();
      const next = session.getView();
      expect(next.seats).toHaveLength(players);
      expect(next.seatAgents).toHaveLength(players - 1);
      expect(next.problem).toBeNull();
      if (players > 5) expect(next.seatAgents[4]?.name).toBe('Reserved seat');
      if (players === 2) {
        expect(next.seats.find((seat) => seat.isButton)).toMatchObject({ position: 'sb', streetBet: 5, isTurn: true });
        expect(next.seats.find((seat) => !seat.isButton)).toMatchObject({ position: 'bb', streetBet: 10 });
      }
    }
    unsubscribe();
  });

  it('supports cancelling a pending size change and ignores invalid sizes', () => {
    const session = newSession();
    for (const size of [1, 10, -1, 2.5, NaN]) session.setTableSize(size);
    expect(session.getView().nextTableSize).toBe(6);
    session.setTableSize(9);
    session.setTableSize(6);
    expect(session.getView().nextTableSize).toBe(6);
  });

  it('moves the bots once someone subscribes, and stops at the hero', () => {
    const session = newSession();
    const unsubscribe = session.subscribe(() => undefined);
    const view = runUntil(session, heroTurnOrOver);
    expect(view.finished || view.seats[HERO_SEAT]?.isTurn === true).toBe(true);
    unsubscribe();
  });

  it('pauses again when the last subscriber leaves', () => {
    const session = newSession();
    session.subscribe(() => undefined)();
    const paused = session.getView();
    vi.advanceTimersByTime(STEP_MS * 20);
    expect(session.getView()).toBe(paused);
  });

  it('keeps pace and hints when the table view unmounts and mounts again', () => {
    const session = newSession(47);
    const unsubscribe = session.subscribe(() => undefined);
    session.setPace('fast');
    session.setHintsEnabled(true);
    unsubscribe();

    expect(session.getView().pace).toBe('fast');
    expect(session.getView().hintsEnabled).toBe(true);
    const resubscribe = session.subscribe(() => undefined);
    expect(session.getView().pace).toBe('fast');
    expect(session.getView().hintsEnabled).toBe(true);
    resubscribe();
  });

  it('does not start the bots for a hand dealt while nobody is watching', () => {
    const session = newSession(3);
    const unsubscribe = session.subscribe(() => undefined);
    playHandWithHeroDecision(session);
    unsubscribe();

    session.nextHand();
    const dealt = session.getView();
    vi.advanceTimersByTime(STEP_MS * 20);
    expect(session.getView()).toBe(dealt);
  });

  it('tells subscribers about every change', () => {
    const session = newSession();
    const listener = vi.fn();
    session.subscribe(listener);
    runUntil(session, heroTurnOrOver);
    expect(listener).toHaveBeenCalled();
  });

  it('ignores a hero action when it is not the hero turn', () => {
    const session = newSession();
    const before = session.getView();
    expect(before.seats[HERO_SEAT]?.isTurn).toBe(false);
    session.act({ type: 'fold' });
    expect(session.getView()).toBe(before);
  });

  it('shows the hero cards and hides the opponents until a showdown', () => {
    const view = newSession().getView();
    expect(view.seats[HERO_SEAT]?.hole).not.toBeNull();
    expect(view.seats.slice(1).every((seat) => seat.hole === null)).toBe(true);
  });

  it('saves the hand and reviews the hero decisions when the hand ends', () => {
    const saved: HandRecord[] = [];
    const session = newSession(3, (record) => {
      saved.push(record);
      return Promise.resolve();
    });
    session.subscribe(() => undefined);
    const view = playHandWithHeroDecision(session);

    expect(view.finished).toBe(true);
    expect(view.review.length).toBeGreaterThan(0);
    expect(view.heroNet).toBe(saved.at(-1)?.heroNet);
    expect(saved.at(-1)).toMatchObject({ source: 'sparring', heroSeat: HERO_SEAT });
    expect(view.sessionHands).toBe(saved.length);
    expect(view.sessionNet).toBe(saved.reduce((sum, record) => sum + record.heroNet, 0));
  });

  it('reports a rejected illegal action instead of throwing', () => {
    const session = newSession(3);
    session.subscribe(() => undefined);
    let view = runUntil(session, heroTurnOrOver);
    while (view.finished) {
      session.nextHand();
      view = runUntil(session, heroTurnOrOver);
    }
    expect(() => {
      session.act({ type: 'raise', to: 1 });
    }).not.toThrow();
    expect(session.getView().problem).toMatch(/Illegal move/);
    expect(session.getView().heroView).not.toBeNull();
  });

  it('deals the next hand with the button one seat further', () => {
    const session = newSession(3);
    session.subscribe(() => undefined);
    playHandWithHeroDecision(session);
    const handNumber = session.getView().handNumber;
    const button = session.getView().seats.findIndex((seat) => seat.isButton);

    session.nextHand();
    const next = session.getView();
    expect(next.handNumber).toBe(handNumber + 1);
    expect(next.finished).toBe(false);
    expect(next.review).toEqual([]);
    expect(next.seats.findIndex((seat) => seat.isButton)).toBe((button + 1) % next.seats.length);
  });

  it('does not deal over a hand that is still running', () => {
    const session = newSession();
    const before = session.getView();
    session.nextHand();
    expect(session.getView()).toBe(before);
  });

  it('says so when a hand could not be saved', async () => {
    const session = newSession(3, () => Promise.reject(new Error('disk full')));
    session.subscribe(() => undefined);
    playHandWithHeroDecision(session);
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getView().problem).toMatch(/Could not save hand: disk full/);
  });

  it('leaves a returned bet out of the pot once the hand is over', () => {
    const session = newSession(3);
    session.subscribe(() => undefined);
    for (let hand = 0; hand < 80; hand += 1) {
      let view = runUntil(session, heroTurnOrOver);
      let allIn = false;
      while (!view.finished) {
        const legal = view.heroView?.legal;
        if (legal?.canRaise === true && !allIn) {
          allIn = true;
          session.act({ type: 'raise', to: legal.maxRaiseTo });
        } else {
          session.act(legal?.canCheck === true ? { type: 'check' } : { type: 'fold' });
        }
        view = runUntil(session, heroTurnOrOver);
      }
      const everyoneFolded = allIn && !view.wentToShowdown && (view.heroNet ?? 0) > 0;
      if (everyoneFolded) {
        expect(view.pot).toBeLessThan(1000);
        expect(view.pot).toBeGreaterThan(view.heroNet ?? 0);
        return;
      }
      session.nextHand();
    }
    throw new Error('No hand ended with everyone folding to the all-in');
  });

  it('exposes explicit TablePhase transitions across agentTurn, heroTurn, and handFinished', () => {
    const session = newSession(3);
    expect(session.getView().phase).toBe('agentTurn');
    session.subscribe(() => undefined);

    let view = runUntil(session, heroTurnOrOver);
    while (view.finished) {
      session.nextHand();
      view = runUntil(session, heroTurnOrOver);
    }
    expect(view.phase).toBe('heroTurn');
    expect(view.heroView).not.toBeNull();

    const finished = playHandWithHeroDecision(session);
    expect(finished.phase).toBe('handFinished');
    expect(finished.finished).toBe(true);
    expect(finished.heroView).toBeNull();
  });

  it('cancels pending timers atomically when seating a cloned PokerStars Twin or resetting lineup', () => {
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
    const pack1 = SAMPLE_POKERSTARS_PACKS[0];
    if (pack1 === undefined) throw new Error('Expected pack 1');
    const viktor = cloneOpponentsFromPokerStars(pack1.text, { source: 'sample_pack' }).profiles.find(
      (p) => p.name === 'VegasViktor',
    );
    if (viktor === undefined) throw new Error('Expected VegasViktor');

    const session = newSession(5);
    session.subscribe(() => undefined);
    // Advance partway into the first bot's turn so a live timer is pending.
    vi.advanceTimersByTime(400);
    const beforeClears = clearSpy.mock.calls.length;

    session.setSeatAgent(1, viktor);
    expect(clearSpy.mock.calls.length).toBeGreaterThan(beforeClears);
    expect(session.seatAgents[0]).toMatchObject({ kind: 'twin', name: 'VegasViktor' });
    expect(session.getView().seats[1]?.name).toBe('VegasViktor');

    // Hand plays cleanly to completion with VegasViktor seated.
    const finished = playHandWithHeroDecision(session);
    expect(finished.phase).toBe('handFinished');

    session.resetLineup();
    expect(session.seatAgents).toEqual(DEFAULT_SEAT_AGENTS);
    expect(session.getView().seats[1]?.name).toBe(DEFAULT_SEAT_AGENTS[0]?.name);
    clearSpy.mockRestore();
  });

  it('rejects out-of-range seat indices on setSeatAgent', () => {
    const session = newSession();
    expect(() => {
      session.setSeatAgent(0, 'maniac');
    }).toThrow(/Opponent seat/);
    expect(() => {
      session.setSeatAgent(6, 'rock');
    }).toThrow(/Opponent seat/);
  });

  it('tracks online Hero tendencies and adapts across completed hands, supporting toggle and reset', () => {
    const session = newSession(3);
    expect(session.adaptiveEnabled).toBe(true);
    expect(session.heroTendencies.handsTracked).toBe(0);

    session.subscribe(() => undefined);
    for (let i = 0; i < 6; i += 1) {
      playHandWithHeroDecision(session);
      if (i < 5) session.nextHand();
    }

    expect(session.heroTendencies.handsTracked).toBeGreaterThanOrEqual(6);
    expect(session.adaptationSummary.handsTracked).toBe(session.heroTendencies.handsTracked);

    session.setAdaptiveEnabled(false);
    expect(session.adaptiveEnabled).toBe(false);
    expect(session.adaptationSummary.enabled).toBe(false);
    expect(session.adaptationSummary.tag).toBeNull();

    session.setAdaptiveEnabled(true);
    expect(session.adaptiveEnabled).toBe(true);

    session.resetAdaptation();
    expect(session.heroTendencies.handsTracked).toBe(0);
    expect(session.adaptationSummary.tag).toBeNull();
  });

  it.each([2, 6, 9])('uses the single R9 policy at a %i-player table', (players) => {
    const session = newSession(81 + players, () => Promise.resolve(), { tableSize: players });
    const unsubscribe = session.subscribe(() => undefined);
    let finished = runUntil(session, heroTurnOrOver);
    while (!finished.finished) {
      const hero = finished.heroView;
      if (hero === null) throw new Error('Expected the hero decision');
      session.act(hero.legal.canCheck ? { type: 'check' } : { type: 'call' });
      finished = runUntil(session, heroTurnOrOver);
    }

    expect(finished.seats).toHaveLength(players);
    expect(finished.r9Learning.learners).toBe(players - 1);
    expect(finished.r9Learning.decisions).toBeGreaterThan(0);
    expect(finished.problem).toBeNull();
    expect(finished.seats.slice(1).map((seat) => seat.name)).toEqual(finished.seatAgents.map((agent) => agent.name));
    expect(finished.seats.reduce((sum, seat) => sum + (seat.net ?? 0), 0)).toBe(0);
    unsubscribe();
  });

  it('changes an eligible legal action through R9 in a heads-up table', () => {
    const changedTraces: R9Trace[] = [];
    const session = newSession(42, () => Promise.resolve(), {
      tableSize: 2,
      adaptiveEnabled: false,
      r9AgentFactory: () => {
        const agent = createR9Agent();
        const wrapper: R9Agent = {
          choose(view, target, next, base, random) {
            const selected = agent.choose(view, target, next, base, random);
            const trace = agent.trace();
            if (trace !== null && (trace.selected.type !== trace.base.type || trace.selected.to !== trace.base.to)) {
              changedTraces.push(trace);
            }
            return selected;
          },
          finish(actions, handIndex, actor, target, seatCount) {
            agent.finish(actions, handIndex, actor, target, seatCount);
          },
          metrics: () => agent.metrics(),
          trace: () => agent.trace(),
        };
        return wrapper;
      },
    });
    const unsubscribe = session.subscribe(() => undefined);
    let finished = session.getView();

    for (let hand = 0; hand < 24 && finished.r9Learning.changed === 0; hand += 1) {
      finished = runUntil(session, heroTurnOrOver);
      while (!finished.finished) {
        const hero = finished.heroView;
        if (hero === null) throw new Error('Expected the hero decision');
        session.act(hero.legal.canCheck ? { type: 'check' } : { type: 'call' });
        finished = runUntil(session, heroTurnOrOver);
      }
      if (finished.r9Learning.changed === 0 && hand < 23) {
        session.nextHand();
        finished = session.getView();
      }
    }

    expect(finished.r9Learning.changed).toBeGreaterThan(0);
    expect(changedTraces.length).toBeGreaterThan(0);
    expect(changedTraces.some((trace) => trace.reason === 'macro-r3' && trace.actorSeat === 1 && trace.targetSeat === HERO_SEAT && trace.nextSeat === HERO_SEAT)).toBe(true);
    expect(finished.problem).toBeNull();
    expect(finished.seats.reduce((sum, seat) => sum + (seat.net ?? 0), 0)).toBe(0);
    unsubscribe();
  });

  it('finishes each preset learner once with only public actions, even when the hero folds', () => {
    const agents: R9Agent[] = [];
    const factory = (): R9Agent => {
      const agent: R9Agent = {
        choose: vi.fn((view, target, next, base) => {
          void view;
          void target;
          void next;
          return base;
        }),
        finish: vi.fn(),
        metrics: () => ({
          actorSeat: null, targetSeat: null, seatCount: null, decisions: 0, r3Eligible: 0,
          changedFromBase: 0, publicObservations: 0, ownResponses: 0, fieldResponses: 0,
          coldChangingProposals: 0, coldAllInProposals: 0, coldAllInsPrevented: 0,
          observedRiverResponses: 0, lastCompletedHandIndex: -1,
        }),
        trace: () => null,
      };
      agents.push(agent);
      return agent;
    };
    const session = newSession(19, () => Promise.resolve(), {
      tableSize: 2,
      r9AgentFactory: factory,
    });
    session.subscribe(() => undefined);
    const turn = runUntil(session, (view) => view.heroView !== null || view.finished);
    expect(turn.heroView).not.toBeNull();
    session.setAdaptiveEnabled(false);
    session.act({ type: 'fold' });

    expect(session.getView().finished).toBe(true);
    const firstAgent = agents[0];
    if (firstAgent === undefined) throw new Error('The first seat learner was not created');
    expect(firstAgent.finish).toHaveBeenCalledTimes(1);
    const finishedArgs = vi.mocked(firstAgent.finish).mock.calls[0];
    expect(finishedArgs?.slice(1)).toEqual([0, 1, HERO_SEAT, 2]);
    const actions = finishedArgs?.[0] ?? [];
    expect(actions.some((action) => action.seat === HERO_SEAT && action.type === 'fold')).toBe(true);
    expect(actions.every((action) => !('hole' in action) && !('cards' in action))).toBe(true);
    expect(actions.every((action) => Object.keys(action).sort().join(',') === 'amount,seat,street,to,type')).toBe(true);
  });

  it('does not add the current hand back after Reset R9 learning', () => {
    const agents: R9Agent[] = [];
    const factory = (): R9Agent => {
      const agent: R9Agent = {
        choose: (view, target, next, base) => {
          void view;
          void target;
          void next;
          return base;
        },
        finish: vi.fn(),
        metrics: () => ({
          actorSeat: null, targetSeat: null, seatCount: null, decisions: 0, r3Eligible: 0,
          changedFromBase: 0, publicObservations: 0, ownResponses: 0, fieldResponses: 0,
          coldChangingProposals: 0, coldAllInProposals: 0, coldAllInsPrevented: 0,
          observedRiverResponses: 0, lastCompletedHandIndex: -1,
        }),
        trace: () => null,
      };
      agents.push(agent);
      return agent;
    };
    const session = newSession(23, () => Promise.resolve(), { tableSize: 2, r9AgentFactory: factory });
    session.subscribe(() => undefined);
    const turn = runUntil(session, (view) => view.heroView !== null || view.finished);
    expect(turn.heroView).not.toBeNull();

    session.resetAgentLearning();
    const resetLearner = agents.at(-1);
    if (resetLearner === undefined) throw new Error('The reset learner was not created');
    session.act({ type: 'fold' });

    expect(session.getView().finished).toBe(true);
    expect(resetLearner.finish).not.toHaveBeenCalled();
  });

  it('resets R9 learners when seats change, an unfinished hand is abandoned, or table size changes', () => {
    const created: number[] = [];
    const factory = (seat: number): R9Agent => {
      created.push(seat);
      return {
        choose: (view, target, next, base) => {
          void view;
          void target;
          void next;
          return base;
        },
        finish: () => undefined,
        metrics: () => ({
          actorSeat: null, targetSeat: null, seatCount: null, decisions: 0, r3Eligible: 0,
          changedFromBase: 0, publicObservations: 0, ownResponses: 0, fieldResponses: 0,
          coldChangingProposals: 0, coldAllInProposals: 0, coldAllInsPrevented: 0,
          observedRiverResponses: 0, lastCompletedHandIndex: -1,
        }),
        trace: () => null,
      };
    };
    const session = newSession(37, () => Promise.resolve(), { tableSize: 6, r9AgentFactory: factory });
    const initialSeatOne = created.filter((seat) => seat === 1).length;

    session.setSeatAgent(2, { style: 'rock', name: 'Rock' });
    expect(created.filter((seat) => seat === 1)).toHaveLength(initialSeatOne + 1);
    expect(created.filter((seat) => seat === 2)).toHaveLength(2);
    expect(created.filter((seat) => seat >= 1 && seat < 6)).toHaveLength(10);

    session.setTableSize(2);
    session.subscribe(() => undefined);
    const finished = playHandWithHeroDecision(session);
    session.nextHand();
    expect(session.getView().seats).toHaveLength(2);
    expect(session.getView().r9Learning.learners).toBe(1);
    expect(created.filter((seat) => seat === 1)).toHaveLength(initialSeatOne + 2);
    expect(finished.r9Learning.learners).toBe(5);
  });
});

describe('profileToPlay', () => {
  /** A player who folds to almost every bet after the flop: the adaptive agents react strongly. */
  const overFolder = {
    heroFoldPost: 18,
    heroFaceBetPost: 20,
    heroFoldPre: 2,
    heroFaceRaisePre: 10,
    heroBetRaisePost: 3,
    heroActPost: 30,
    handsTracked: 40,
  };
  const flopStab = { heroInPot: true, street: 'flop' as const, canCheck: true, opponents: 1, situation: 'unopened' as const, heroInBlinds: true };
  const twin: SeatAgentConfig = { kind: 'twin', twinId: 'ps-x', name: 'X', styleLabel: 'Balanced', profile: { ...BOTS.maniac.profile, enter: { ...BOTS.maniac.profile.enter } } };
  const preset: SeatAgentConfig = { kind: 'preset', style: 'solid', name: 'Balanced' };

  it('lets a preset agent adapt to the player', () => {
    expect(profileToPlay(preset, true, overFolder, flopStab)).not.toEqual(BOTS.solid.profile);
  });

  it('never adapts a seated twin, so it keeps the cloned style', () => {
    expect(profileToPlay(twin, true, overFolder, flopStab)).toEqual(BOTS.maniac.profile);
  });

  it('plays every base profile when adaptation is off', () => {
    expect(profileToPlay(preset, false, overFolder, flopStab)).toEqual(BOTS.solid.profile);
  });
});
