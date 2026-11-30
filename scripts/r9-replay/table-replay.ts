import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  currentState,
  chooseLegalAction,
  startNextHand,
  startSession,
  updateProfile,
  type PublicDecisionView,
  type PublicHandEvidence,
  type PlayerAction,
} from '../../src/game/r9/six-seat';

interface FingerprintFixture {
  format: string;
  license: string;
  source: string;
  sourceSha256: string;
  fingerprintMethod: string;
  playerPolicy: string;
  handsPerSeed: number;
  seeds: number[];
  sessions: Record<string, string>;
  orderedSessionsSha256: string;
}

const fixture = JSON.parse(readFileSync(new URL('./fixtures/six-seat-trajectory-hashes.json', import.meta.url), 'utf8')) as FingerprintFixture;
assert.equal(fixture.format, 'r9-six-seat-trajectory-fingerprints-v1');

function playerAction(decision: PublicDecisionView): PlayerAction {
  return decision.legal.canCheck ? { type: 'check' } : { type: 'call' };
}

function publicRecord(evidence: PublicHandEvidence) {
  return {
    handNumber: evidence.handNumber,
    smallBlind: evidence.smallBlind,
    bigBlind: evidence.bigBlind,
    heroSeat: evidence.heroSeat,
    seats: evidence.seats,
    heroCards: evidence.heroCards,
    board: evidence.board,
    revealed: evidence.revealed,
    actions: evidence.actions,
    nets: evidence.nets,
    heroNet: evidence.heroNet,
    wentToShowdown: evidence.wentToShowdown,
  };
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function replay(seed: number, hands: number) {
  const session = startSession({ seed, firstButton: 0, mode: 'macro' });
  const records: ReturnType<typeof publicRecord>[] = [];
  let decisions = 0;
  for (let handIndex = 0; handIndex < hands; handIndex += 1) {
    let state = currentState(session);
    for (let turn = 0; state.status === 'decision'; turn += 1) {
      assert.ok(turn < 100, `player action loop exceeded its bound at hand ${handIndex + 1}`);
      assert.equal(state.decision.seat, 0, 'the public session exposed a decision for a non-player seat');
      decisions += 1;
      state = chooseLegalAction(session, playerAction(state.decision));
    }
    assert.equal(state.status, 'handComplete', `hand ${handIndex + 1} did not complete`);
    assert.equal(state.evidence.handNumber, handIndex + 1);
    const record = publicRecord(state.evidence);
    assert.equal(record.nets.length, 6);
    assert.equal(record.nets.reduce((sum, value) => sum + value, 0), 0, 'seat payouts must balance');
    assert.equal(record.nets[record.heroSeat], record.heroNet);
    records.push(record);
    updateProfile(session, state.evidence);
    if (handIndex + 1 < hands) startNextHand(session);
  }
  return { seed, hands, decisions, records };
}

const sessions = fixture.seeds.map((seed) => replay(seed, fixture.handsPerSeed));
let publicActionRows = 0;
let showdowns = 0;
for (const session of sessions) {
  const digest = sha256(JSON.stringify(session));
  assert.equal(digest, fixture.sessions[String(session.seed)], `public trajectory changed for seed ${session.seed}`);
  for (const record of session.records) {
    publicActionRows += record.actions.length;
    showdowns += Number(record.wentToShowdown);
  }
}

const orderedSessionsSha256 = sha256(JSON.stringify(sessions));
assert.equal(orderedSessionsSha256, fixture.orderedSessionsSha256, 'ordered public trajectory fingerprint changed');
console.log(JSON.stringify({
  protocol: 'r9-six-seat-archived-trajectory-fingerprint-replay-v1',
  reference: 'hashes of the original synthetic public trajectories; the historical source is not imported by this public replay',
  sourceSha256: fixture.sourceSha256,
  license: fixture.license,
  seeds: fixture.seeds,
  handsPerSeed: fixture.handsPerSeed,
  handsCompared: sessions.reduce((sum, session) => sum + session.records.length, 0),
  publicActionRows,
  showdowns,
  allSeatPayoutsZeroSum: true,
  hiddenOpponentCardsIncluded: false,
  orderedSessionsSha256,
  matchedArchivedFingerprints: true,
}, null, 2));
