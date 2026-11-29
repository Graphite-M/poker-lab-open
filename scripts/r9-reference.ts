import { startSession, currentState, chooseLegalAction, updateProfile, startNextHand } from '../src/game/r9/six-seat';
import type { PlayerAction, PublicDecisionView, PublicHandEvidence } from '../src/game/r9/six-seat';

const args = process.argv.slice(2);
const numberArg = (name: string, fallback: number): number => {
  const index = args.indexOf(name);
  if (index < 0) return fallback;
  const value = Number(args[index + 1]);
  if (!Number.isSafeInteger(value)) throw new Error(`${name} needs a whole-number value`);
  return value;
};

const seed = numberArg('--seed', 90517);
const hands = numberArg('--hands', 6);
if (hands < 1 || hands > 100) throw new Error('--hands must be between 1 and 100');

function sampleAction(decision: PublicDecisionView): PlayerAction {
  if (decision.legal.canCheck) return { type: 'check' };
  return { type: 'call' };
}

const session = startSession({ seed, firstButton: 0, mode: 'macro' });
const records: PublicHandEvidence[] = [];
for (let handIndex = 0; handIndex < hands; handIndex += 1) {
  let state = currentState(session);
  for (let turn = 0; state.status === 'decision'; turn += 1) {
    if (turn >= 100) throw new Error(`Action loop exceeded its bound in hand ${handIndex + 1}`);
    state = chooseLegalAction(session, sampleAction(state.decision));
  }
  if (state.status !== 'handComplete') throw new Error(`Hand ${handIndex + 1} did not complete`);
  records.push(state.evidence);
  updateProfile(session, state.evidence);
  if (handIndex + 1 < hands) {
    const next = startNextHand(session);
    if (next.status !== 'decision' && next.status !== 'handComplete') throw new Error('Unexpected next-hand state');
  }
}

console.log(JSON.stringify({
  edition: 'LEM Poker Lite R9 original six-seat reference',
  apiVersion: '4.0.0-r9-cold-river',
  seed,
  hands,
  playerPolicy: 'check when legal; otherwise call',
  note: 'Only the player cards, public board, shown showdown cards, public actions, and public net payouts are included.',
  records,
}, null, 2));
