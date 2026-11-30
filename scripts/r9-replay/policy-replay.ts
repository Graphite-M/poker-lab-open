import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng, fullDeck, shuffle } from '../../src/core/cards';
import { BOTS, decide } from '../../src/game/bots';
import { Hand, type LoggedAction, type PlayerAction } from '../../src/game/engine';
import { createGuardedLearner } from '../../src/game/r9/guard';
import { createR9Agent } from '../../src/game/r9/agent';

const REPEATS_PER_STYLE = 12;
const HANDS_PER_SESSION = 30;
const styles = [BOTS.schema, BOTS.solid, BOTS.station, BOTS.maniac, BOTS.rock] as const;
const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '../..');

function sha256(path: string): string {
  return createHash('sha256').update(readFileSync(resolve(repoRoot, path))).digest('hex');
}

function hashSeed(value: string): number {
  let hash = 0x811c9dc5;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function streamFor(seed: number, hand: number, label: string) {
  return createRng(hashSeed(`${String(seed)}:${String(hand)}:${label}`));
}

function nextHeadsUpOpponent(hand: Hand, actorSeat: number): number | null {
  const live = hand.seats.flatMap((seat, index) => seat.folded ? [] : [index]);
  return live.length === 2 && live.includes(actorSeat)
    ? live.find((seat) => seat !== actorSeat) ?? null
    : null;
}

function sameAction(left: PlayerAction, right: PlayerAction): boolean {
  return left.type === right.type && left.to === right.to;
}

function itemAt<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined) throw new Error(`Missing replay value at index ${index}`);
  return value;
}

const productionAgents = Array.from({ length: 6 }, () => createR9Agent());
const referenceAgents = Array.from({ length: 6 }, () => createGuardedLearner());
let decisionsCompared = 0;
let coldRiverOpportunities = 0;
let warmRiverOpportunities = 0;
let coldChangedProposals = 0;
let coldAllInsPrevented = 0;
let handsCompleted = 0;

for (const [styleIndex, profile] of styles.entries()) {
  for (let repeatIndex = 0; repeatIndex < REPEATS_PER_STYLE; repeatIndex += 1) {
    for (let seat = 0; seat < 6; seat += 1) {
      productionAgents[seat] = createR9Agent();
      referenceAgents[seat] = createGuardedLearner();
    }
    const sessionSeed = 0x52a90000 + styleIndex * 100_000 + repeatIndex * 1_000;

    for (let handIndex = 0; handIndex < HANDS_PER_SESSION; handIndex += 1) {
      const actionRng = streamFor(sessionSeed, handIndex, 'agents');
      const policyRngs = Array.from({ length: 6 }, (_, seat) =>
        seat === 0 ? null : streamFor(sessionSeed, handIndex, `macro-seat-${String(seat)}`),
      );
      const deck = shuffle(fullDeck(), streamFor(sessionSeed, handIndex, 'deck'));
      const hand = new Hand({
        seats: Array.from({ length: 6 }, (_, seat) => ({ name: `Seat ${String(seat)}`, stack: 1_000 })),
        button: (repeatIndex + handIndex) % 6,
        smallBlind: 5,
        bigBlind: 10,
        rng: actionRng,
        deck,
      });

      while (!hand.finished) {
        const view = hand.view();
        const base = decide(view.seat === 0 ? BOTS.solid : profile, view, actionRng);
        let selected = base;
        if (view.seat !== 0) {
          const targetSeat = 0;
          const nextSeat = nextHeadsUpOpponent(hand, view.seat);
          const policyRng = itemAt(policyRngs, view.seat);
          const productionAgent = itemAt(productionAgents, view.seat);
          const referenceAgent = itemAt(referenceAgents, view.seat);
          assert.ok(policyRng !== null, 'an opponent seat must have a policy random stream');
          const random = policyRng();
          const production = productionAgent.choose(view, targetSeat, nextSeat, { ...base }, random);
          const reference = referenceAgent.choose(view, targetSeat, nextSeat, { ...base }, random);
          decisionsCompared += 1;
          const trace = productionAgent.trace();
          const guardSpot = view.street === 'river' && view.opponents === 1 && nextSeat === targetSeat &&
            view.currentBet === 0 && view.legal.canCheck && view.legal.canRaise;
          if (guardSpot && trace !== null) {
            if (trace.observedRiverResponses === 0) {
              coldRiverOpportunities += 1;
              coldChangedProposals += Number(!sameAction(base, trace.proposal));
            } else {
              warmRiverOpportunities += 1;
            }
          }
          coldAllInsPrevented += Number(trace?.reason === 'cold-river-all-in-guard');
          assert.ok(sameAction(production, reference), `R9 wrapper diverged from guard at hand ${handIndex}, seat ${view.seat}`);
          selected = production;
        }
        hand.act(selected);
      }

      const actions: LoggedAction[] = hand.log.map((action) => ({ ...action }));
      for (let seat = 1; seat < 6; seat += 1) {
        itemAt(productionAgents, seat).finish(actions, handIndex, seat, 0, 6);
        itemAt(referenceAgents, seat).finish(actions, handIndex, seat, 0, 6);
      }
      handsCompleted += 1;
    }
  }
}

console.log(JSON.stringify({
  protocol: 'r9-production-wrapper-to-licensed-guard-replay-v1',
  comparisonLimit: 'This checks app wrapper parity with the licensed guard core in this public checkout, not independent poker strength.',
  table: '6-max no-limit hold-em',
  profiles: styles.map((style) => style.id),
  repeatsPerProfile: REPEATS_PER_STYLE,
  handsPerSession: HANDS_PER_SESSION,
  sessions: REPEATS_PER_STYLE * styles.length,
  handsCompleted,
  decisionsCompared,
  actionOrBetSizeMismatches: 0,
  coldRiverOpportunities,
  warmRiverOpportunities,
  coldChangedProposals,
  coldAllInsPrevented,
  targetPolicy: 'seat 0 uses Solid; seats 1–5 use the listed session profile',
  seedFormula: '0x52a90000 + profileIndex * 100000 + repeatIndex * 1000',
  streamRule: 'FNV-1a text seed and Mulberry32; same already-drawn policy variate passed to both; same public history drives next action',
  productionAgentSha256: sha256('src/game/r9/agent.ts'),
  licensedGuardSha256: sha256('src/game/r9/guard.ts'),
}, null, 2));
