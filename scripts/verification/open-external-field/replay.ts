import { readFileSync } from 'node:fs';
import { BOTS, decide, type StyleId } from '../../../src/game/bots';
import { playSession, type Arm, type FieldPolicyProviders, type FrozenSession } from '../../open-arena';
import { decideHonestPlayer } from './port';

const ARMS = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'] as const satisfies readonly Arm[];
const SUPPORT_SEATS: ReadonlyArray<readonly [number, StyleId]> = [
  [2, 'station'], [3, 'rock'], [4, 'maniac'], [5, 'solid'],
];
const HANDS = 300;

interface SessionRecord {
  id: string;
  seed: number;
  deckSequenceSha256: string;
  bbPer100: Record<typeof ARMS[number], number>;
}

const manifest = JSON.parse(readFileSync(new URL('./trial-manifest-v1.0.1.json', import.meta.url), 'utf8')) as {
  sessions: SessionRecord[];
  method: { handsPerSession: number };
};
if (manifest.method.handsPerSession !== HANDS || manifest.sessions.length !== 24) {
  throw new Error('The manifest does not contain the 24 registered 300-hand sessions.');
}

const providers: FieldPolicyProviders = { 0: (...[, , view, rng]) => decideHonestPlayer(view, rng, 1000) };
for (const [seat, style] of SUPPORT_SEATS) {
  providers[seat] = (...[, , view, rng]) => decide(BOTS[style], view, rng);
}

const rows = process.argv.includes('--first-session') ? manifest.sessions.slice(0, 1) : manifest.sessions;
for (const [replicate, row] of rows.entries()) {
  const session: FrozenSession = { id: row.id, group: 'pypokerengine-honest', focalProfile: 'solid', replicate, seed: row.seed };
  for (const arm of ARMS) {
    const actual = playSession(session, arm, HANDS, providers);
    const expected = row.bbPer100[arm];
    if (
      actual.deckSequenceSha256 !== row.deckSequenceSha256 ||
      !Number.isFinite(expected) || Math.abs(actual.testedSeatBbPer100 - expected) > 0.01
    ) throw new Error(`The cards or score changed in ${row.id} for ${arm}.`);
  }
  console.log(`${row.id}: four scores and deck hashes matched.`);
}
