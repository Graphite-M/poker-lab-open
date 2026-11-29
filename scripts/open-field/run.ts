import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { aggregatePolicySessions, pairedBootstrapMaxT, playSession,
  type Arm, type FieldPolicyProvider, type FrozenSession, type SessionResult } from '../open-arena';
import { fieldAction, type FieldStyle } from './opponents';

interface FieldProtocol {
  fieldSourceSHA256: string;
  handsPerSession: number;
  bootstrapReplicates: number;
  bootstrapSeed: number;
  sessions: { profile: FieldStyle; replicate: number; seed: number }[];
  otherSeatsInOrder: FieldStyle[];
}

const ARMS: readonly Arm[] = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'];
const digest = (data: Buffer) => createHash('sha256').update(data).digest('hex');

async function main() {
  const out = resolve(process.argv[2] ?? 'reports/open-field');
  const protocolBytes = await readFile(new URL('./protocol.json', import.meta.url));
  const protocol = JSON.parse(protocolBytes.toString()) as FieldProtocol;
  const fieldHash = digest(await readFile(new URL('./opponents.ts', import.meta.url)));
  if (fieldHash !== protocol.fieldSourceSHA256) throw new Error('Held-out opponent code differs from registered field');
  if (protocol.otherSeatsInOrder.length !== 4 || new Set(protocol.sessions.map(s => s.seed)).size !== 32) {
    throw new Error('The field requires four supporting opponents and 32 distinct session seeds');
  }
  await mkdir(out, { recursive: true });
  const results: SessionResult[] = [];
  for (const spec of protocol.sessions) {
    const session: FrozenSession = {
      id: spec.profile + '-' + String(spec.replicate), group: spec.profile, seed: spec.seed,
      replicate: spec.replicate, focalProfile: 'solid',
    };
    // All five opponent slots use this field, including the focal seat. No default style is played.
    const provider: FieldPolicyProvider = (_session, seat, view, rng, handIndex) => {
      const style = seat === 0 ? spec.profile : protocol.otherSeatsInOrder[seat - 2];
      if (style === undefined || seat === 1 || handIndex === undefined) throw new Error('Unexpected opponent seat or hand');
      return fieldAction(view, rng, style, handIndex);
    };
    const opponents = { 0: provider, 2: provider, 3: provider, 4: provider, 5: provider };
    const four = ARMS.map(arm => playSession(session, arm, protocol.handsPerSession, opponents));
    if (new Set(four.map(row => row.deckSequenceSha256)).size !== 1 || four.some(r => r.hands !== protocol.handsPerSession)) {
      throw new Error('The four policies must complete the same deals');
    }
    results.push(...four);
    process.stderr.write(`Completed paired session ${String(results.length / ARMS.length)} of ${String(protocol.sessions.length)}\n`);
  }
  const policies = Object.fromEntries(ARMS.map(arm => [arm, aggregatePolicySessions(results, arm)]));
  const sessions = protocol.sessions.map(spec => {
    const rows = results.filter(row => row.seed === spec.seed);
    return {
      sessionId: spec.profile + '-' + String(spec.replicate), stratum: spec.profile,
      arms: Object.fromEntries(rows.map(row => [row.arm, row.testedSeatBbPer100])),
    };
  });
  const paired = pairedBootstrapMaxT(sessions, ARMS.slice(1), 'fixed-solid', protocol.bootstrapReplicates, protocol.bootstrapSeed);
  const raw = results.map(row => ({
    session: row.sessionId, group: row.group, seed: row.seed, arm: row.arm, hands: row.hands,
    bbPer100: row.testedSeatBbPer100, observations: row.observedFocalResponses,
    offers: row.focalOffers, timedDecisions: row.decisionLatencyUs.length,
    deckSequenceSha256: row.deckSequenceSha256, counterfactual: row.counterfactual,
  }));
  const report = { registeredProtocolSHA256: digest(protocolBytes), opponentSHA256: fieldHash,
    handsPerPolicy: protocol.sessions.length * protocol.handsPerSession,
    paired, policies, sessions: raw };
  await writeFile(resolve(out, 'results.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  await writeFile(resolve(out, 'timings-us.json'), JSON.stringify(results.map(row => ({
    session: row.sessionId, arm: row.arm, microseconds: row.decisionLatencyUs,
  }))) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify(paired, null, 2) + '\n');
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
