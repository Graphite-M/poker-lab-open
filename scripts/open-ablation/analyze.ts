import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRng } from '../../src/core/cards';
import { pairedBootstrapMaxT, type PairedMetricSession } from '../open-arena';

const root = process.cwd();
const ARMS = ['r14-open', 'r15-open', 'r16-open'] as const;
const ALL_ARMS = ['fixed-solid', ...ARMS] as const;
const BOOTSTRAP_REPLICATES = 10_000;
const ARENA_BOOTSTRAP_SEED = 0x41424c31;
const FIELD_BOOTSTRAP_SEED = 0x41424c32;
const ZERO_EPSILON = 1e-12;
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

type Agent = (typeof ARMS)[number];

interface CompactArenaRow {
  sessionId: string;
  group: string;
  seed: number;
  arm: string;
  hands: number;
  testedSeatBbPer100: number;
  deckSequenceSha256: string;
  counterfactual: {
    decisions: number;
    learnedDifferentActionsFromEmptyMemory: number;
    learnedDifferentSizesFromEmptyMemory: number;
    learnedOpeningBetsDifferentFromEmptyMemory: number;
  } | null;
}

interface CompactFieldRow {
  session: string;
  group: string;
  seed: number;
  arm: string;
  hands: number;
  bbPer100: number;
  deckSequenceSha256: string;
  counterfactual: {
    decisions: number;
    learnedDifferentActionsFromEmptyMemory: number;
    learnedDifferentSizesFromEmptyMemory: number;
    learnedOpeningBetsDifferentFromEmptyMemory: number;
  } | null;
}

interface MainResults {
  frozenPlanSha256: string;
  sourceSha256: Record<string, string>;
  completedSessions: number;
  handsPerPolicy: number;
  sessionResults: CompactArenaRow[];
}

interface FieldResults {
  registeredProtocolSHA256: string;
  opponentSHA256: string;
  handsPerPolicy: number;
  sessions: CompactFieldRow[];
}

interface ArenaSourceFreeze {
  frozenPlanSha256: string;
  sourceSha256: Record<string, string>;
  sessions: { id: string; group: string; seed: number }[];
}

interface PrimaryArena {
  sessions: CompactArenaRow[];
}

interface PrimaryField {
  sessions: CompactFieldRow[];
}

interface DeltaRow {
  sessionId: string;
  group: string;
  seed: number;
  arms: Record<string, number>;
  deckDigests: Record<string, string>;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function sampleSd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const average = values.reduce((sum, value) => sum + value, 0) / values.length;
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1));
}

function stratifiedEstimate(byGroup: ReadonlyMap<string, readonly number[]>, groupSizes: ReadonlyMap<string, number>) {
  const total = [...groupSizes.values()].reduce((sum, size) => sum + size, 0);
  let estimate = 0;
  let variance = 0;
  for (const [group, values] of byGroup) {
    const size = groupSizes.get(group);
    if (size === undefined || values.length < 2) throw new Error(`Missing or small bootstrap group: ${group}`);
    const weight = size / total;
    const average = values.reduce((sum, value) => sum + value, 0) / values.length;
    estimate += weight * average;
    variance += weight * weight * sampleSd(values) ** 2 / values.length;
  }
  return { mean: estimate, standardError: Math.sqrt(variance) };
}

/** Counts max-t bootstrap draws that have zero SE at a center other than the observed one. */
function diagnoseZeroSe(
  sessions: readonly PairedMetricSession[],
  seed: number,
  replicates: number,
): Record<string, { zeroSeDifferentCenter: number; zeroSeAtObservedCenter: number }> {
  const groups = new Map<string, PairedMetricSession[]>();
  for (const session of sessions) {
    const rows = groups.get(session.stratum) ?? [];
    rows.push(session);
    groups.set(session.stratum, rows);
  }
  const groupSizes = new Map([...groups].map(([group, rows]) => [group, rows.length]));
  const observed = Object.fromEntries(ARMS.map((arm) => {
    const byGroup = new Map<string, number[]>();
    for (const session of sessions) {
      const row = byGroup.get(session.stratum) ?? [];
      row.push(session.arms[arm] ?? 0);
      byGroup.set(session.stratum, row);
    }
    return [arm, stratifiedEstimate(byGroup, groupSizes)];
  })) as Record<Agent, { mean: number; standardError: number }>;
  const counts = Object.fromEntries(ARMS.map((arm) => [arm, { zeroSeDifferentCenter: 0, zeroSeAtObservedCenter: 0 }])) as
    Record<Agent, { zeroSeDifferentCenter: number; zeroSeAtObservedCenter: number }>;
  const rng = createRng(seed);
  const orderedGroups = [...groups.values()];
  for (let replicate = 0; replicate < replicates; replicate += 1) {
    const sampled = Object.fromEntries(ARMS.map((arm) => [arm, new Map<string, number[]>()])) as
      Record<Agent, Map<string, number[]>>;
    for (const group of orderedGroups) {
      const groupName = group[0]?.stratum;
      if (groupName === undefined) throw new Error('Bootstrap group has no name');
      const values = Object.fromEntries(ARMS.map((arm) => [arm, [] as number[]])) as Record<Agent, number[]>;
      for (let draw = 0; draw < group.length; draw += 1) {
        const session = group[Math.floor(rng() * group.length)];
        if (session === undefined) throw new Error('A paired bootstrap draw is missing');
        for (const arm of ARMS) values[arm].push(session.arms[arm] ?? 0);
      }
      for (const arm of ARMS) sampled[arm].set(groupName, values[arm]);
    }
    for (const arm of ARMS) {
      const estimate = stratifiedEstimate(sampled[arm], groupSizes);
      if (estimate.standardError === 0) {
        const center = observed[arm].mean;
        if (Math.abs(estimate.mean - center) > ZERO_EPSILON) counts[arm].zeroSeDifferentCenter += 1;
        else counts[arm].zeroSeAtObservedCenter += 1;
      }
    }
  }
  return counts;
}

function joinArena(primary: PrimaryArena, ablation: MainResults): DeltaRow[] {
  const byKey = new Map(ablation.sessionResults.map((row) => [`${row.sessionId}\t${row.arm}`, row]));
  assert(primary.sessions.length === 160 && ablation.sessionResults.length === 160, 'Arena must contain exactly 40 × 4 paired rows');
  const originalByKey = new Map(primary.sessions.map((row) => [`${row.sessionId}\t${row.arm}`, row]));
  const deltaBySession = new Map<string, DeltaRow>();
  for (const original of primary.sessions) {
    const replay = byKey.get(`${original.sessionId}\t${original.arm}`);
    assert(replay !== undefined, `Missing ablation arena row ${original.sessionId}/${original.arm}`);
    assert(replay.seed === original.seed && replay.hands === original.hands && replay.group === original.group,
      `Arena seed, group or hand count changed for ${original.sessionId}/${original.arm}`);
    assert(replay.deckSequenceSha256 === original.deckSequenceSha256,
      `Arena deck sequence changed for ${original.sessionId}/${original.arm}`);
    if (original.arm === 'fixed-solid') {
      assert(Math.abs(replay.testedSeatBbPer100 - original.testedSeatBbPer100) < ZERO_EPSILON,
        `The fixed Solid control changed for ${original.sessionId}`);
    } else if (ARMS.includes(original.arm as Agent)) {
      assert(replay.counterfactual !== null, `Ablation diagnostics missing for ${original.sessionId}/${original.arm}`);
      assert(replay.counterfactual.learnedDifferentActionsFromEmptyMemory === 0 &&
        replay.counterfactual.learnedDifferentSizesFromEmptyMemory === 0 &&
        replay.counterfactual.learnedOpeningBetsDifferentFromEmptyMemory === 0,
      `An ablated agent acted differently from its empty-memory copy in ${original.sessionId}/${original.arm}`);
    }
  }
  for (const sessionId of new Set(primary.sessions.map((row) => row.sessionId))) {
    const originalDecks = new Set(primary.sessions.filter((row) => row.sessionId === sessionId).map((row) => row.deckSequenceSha256));
    const replayDecks = new Set(ablation.sessionResults.filter((row) => row.sessionId === sessionId).map((row) => row.deckSequenceSha256));
    assert(originalDecks.size === 1 && replayDecks.size === 1,
      `Policies in the same arena session did not share one ordered deck sequence: ${sessionId}`);
  }
  for (const session of primary.sessions.filter((row) => row.arm === 'fixed-solid')) {
    const deltas: Record<string, number> = { zero: 0 };
    const deckDigests: Record<string, string> = {};
    for (const arm of ARMS) {
      const normal = originalByKey.get(`${session.sessionId}\t${arm}`);
      const prior = byKey.get(`${session.sessionId}\t${arm}`);
      assert(normal !== undefined && prior !== undefined, `An arena arm is missing for ${session.sessionId}/${arm}`);
      deltas[arm] = normal.testedSeatBbPer100 - prior.testedSeatBbPer100;
      deckDigests[arm] = prior.deckSequenceSha256;
    }
    deltaBySession.set(session.sessionId, {
      sessionId: session.sessionId, group: session.group, seed: session.seed, arms: deltas, deckDigests,
    });
  }
  return [...deltaBySession.values()];
}

function joinField(primary: PrimaryField, ablation: FieldResults): DeltaRow[] {
  const byKey = new Map(ablation.sessions.map((row) => [`${row.session}\t${row.arm}`, row]));
  assert(primary.sessions.length === 128 && ablation.sessions.length === 128, 'Independent field must contain exactly 32 × 4 paired rows');
  const originalByKey = new Map(primary.sessions.map((row) => [`${row.session}\t${row.arm}`, row]));
  const deltaBySession = new Map<string, DeltaRow>();
  for (const original of primary.sessions) {
    const replay = byKey.get(`${original.session}\t${original.arm}`);
    assert(replay !== undefined, `Missing ablation field row ${original.session}/${original.arm}`);
    assert(replay.seed === original.seed && replay.hands === original.hands && replay.group === original.group,
      `Field seed, group or hand count changed for ${original.session}/${original.arm}`);
    assert(replay.deckSequenceSha256 === original.deckSequenceSha256,
      `Field deck sequence changed for ${original.session}/${original.arm}`);
    if (original.arm === 'fixed-solid') {
      assert(Math.abs(replay.bbPer100 - original.bbPer100) < ZERO_EPSILON,
        `The field fixed Solid control changed for ${original.session}`);
    } else if (ARMS.includes(original.arm as Agent)) {
      assert(replay.counterfactual !== null, `Field ablation diagnostics missing for ${original.session}/${original.arm}`);
      assert(replay.counterfactual.learnedDifferentActionsFromEmptyMemory === 0 &&
        replay.counterfactual.learnedDifferentSizesFromEmptyMemory === 0 &&
        replay.counterfactual.learnedOpeningBetsDifferentFromEmptyMemory === 0,
      `A field ablation acted differently from its empty-memory copy in ${original.session}/${original.arm}`);
    }
  }
  for (const sessionId of new Set(primary.sessions.map((row) => row.session))) {
    const originalDecks = new Set(primary.sessions.filter((row) => row.session === sessionId).map((row) => row.deckSequenceSha256));
    const replayDecks = new Set(ablation.sessions.filter((row) => row.session === sessionId).map((row) => row.deckSequenceSha256));
    assert(originalDecks.size === 1 && replayDecks.size === 1,
      `Policies in the same field session did not share one ordered deck sequence: ${sessionId}`);
  }
  for (const session of primary.sessions.filter((row) => row.arm === 'fixed-solid')) {
    const deltas: Record<string, number> = { zero: 0 };
    const deckDigests: Record<string, string> = {};
    for (const arm of ARMS) {
      const normal = originalByKey.get(`${session.session}\t${arm}`);
      const prior = byKey.get(`${session.session}\t${arm}`);
      assert(normal !== undefined && prior !== undefined, `A field arm is missing for ${session.session}/${arm}`);
      deltas[arm] = normal.bbPer100 - prior.bbPer100;
      deckDigests[arm] = prior.deckSequenceSha256;
    }
    deltaBySession.set(session.session, {
      sessionId: session.session, group: session.group, seed: session.seed, arms: deltas, deckDigests,
    });
  }
  return [...deltaBySession.values()];
}

function analyzeField(rows: readonly DeltaRow[], bootstrapSeed: number) {
  const paired: PairedMetricSession[] = rows.map((row) => ({
    sessionId: row.sessionId,
    stratum: row.group,
    arms: row.arms,
  }));
  const intervals = pairedBootstrapMaxT(paired, ARMS, 'zero', BOOTSTRAP_REPLICATES, bootstrapSeed);
  const zeroSe = diagnoseZeroSe(paired, bootstrapSeed, BOOTSTRAP_REPLICATES);
  const perAgent = Object.fromEntries(ARMS.map((arm) => {
    const values = rows.map((row) => row.arms[arm] ?? 0);
    const estimate = intervals.intervals[arm];
    assert(estimate !== undefined, `Missing bootstrap interval for ${arm}`);
    const nonzeroPairedDeltaSessions = values.filter((value) => Math.abs(value) > ZERO_EPSILON).length;
    const identicalEverySession = nonzeroPairedDeltaSessions === 0;
    const zeroSeDiagnostics = zeroSe[arm];
    const unstableStudentization = zeroSeDiagnostics.zeroSeDifferentCenter > 0;
    return [arm, {
      meanLearnedMinusOwnPriorBbPer100: estimate.mean,
      familywise95CiBbPer100: estimate.ci95Simultaneous,
      standardErrorBbPer100: estimate.standardError,
      nonzeroPairedDeltaSessions,
      totalPairedSessions: rows.length,
      identicalOutcomesOnEverySession: identicalEverySession,
      intervalInterpretation: identicalEverySession
        ? 'The [0, 0] interval describes identical outcomes in this finite sample; it is not a general equivalence result.'
        : unstableStudentization
          ? 'The registered bootstrap interval is reported, but zero-SE resamples at a different center make inference unstable; do not interpret it as a reliable confirmation of benefit or harm.'
          : 'Paired, stratified session bootstrap with max-|t| familywise correction across R14, R15 and R16.',
      zeroSeBootstrapReplicates: zeroSeDiagnostics,
    }];
  })) as Record<Agent, unknown>;
  return {
    pairedSessions: rows.map((row) => ({
      sessionId: row.sessionId,
      group: row.group,
      seed: row.seed,
      learnedMinusPriorBbPer100: Object.fromEntries(ARMS.map((arm) => [arm, row.arms[arm]])),
      deckSequenceSha256: row.deckDigests,
    })),
    familywise: {
      method: '10,000 paired, stratified session resamples; fixed profile weights; max-|t| correction for three Open-agent contrasts; two-sided 95%.',
      bootstrapSeed,
      maxT95CriticalValue: intervals.maxT95CriticalValue,
      perAgent,
    },
  };
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const replaceOutput = args.includes('--replace-output');
  const [arenaResultArg, fieldResultArg, freezeArg, outputArg, privateOutputArg] = args.filter((arg) => arg !== '--replace-output');
  if (arenaResultArg === undefined || fieldResultArg === undefined || freezeArg === undefined || outputArg === undefined) {
    throw new Error('Usage: pnpm exec tsx scripts/open-ablation/analyze.ts <arena-results.json> <field-results.json> <ablation-freeze.json> <output.json> [private-copy.json]');
  }
  const arenaResultPath = resolve(root, arenaResultArg);
  const fieldResultPath = resolve(root, fieldResultArg);
  const freezePath = resolve(root, freezeArg);
  const outputPath = resolve(root, outputArg);
  const privateOutputPath = privateOutputArg === undefined ? null : resolve(root, privateOutputArg);
  const [primaryArena, primaryField, arenaReplay, fieldReplay, freeze, mainResultsBytes, fieldResultsBytes, freezeBytes, originalFreeze, fieldPlan] = await Promise.all([
    readJson<PrimaryArena>(resolve(root, 'docs/verification/open-table-1.1.0.json')),
    readJson<PrimaryField>(resolve(root, 'docs/verification/open-challenge-1.1.0.json')),
    readJson<MainResults>(arenaResultPath),
    readJson<FieldResults>(fieldResultPath),
    readJson<ArenaSourceFreeze>(freezePath),
    readFile(arenaResultPath), readFile(fieldResultPath), readFile(freezePath),
    readJson<{ sessions: { id: string; group: string; seed: number }[] }>(resolve(root, 'docs/verification/open-arena-freeze-1.1.0.json')),
    readJson<{ sessions: { profile: string; replicate: number; seed: number }[]; handsPerSession: number }>(resolve(root, 'scripts/open-field/protocol.json')),
  ]);
  const exactArenaPlan = JSON.stringify(freeze.sessions.map(({ id, group, seed }) => [id, group, seed])) ===
    JSON.stringify(originalFreeze.sessions.map(({ id, group, seed }) => [id, group, seed]));
  assert(exactArenaPlan, 'Generated arena seed plan differs from the published freeze');
  assert(fieldPlan.sessions.length === 32 && fieldPlan.handsPerSession === 600,
    'The field seed plan is no longer the registered 32 × 600 plan');
  const fieldKeys = new Set(fieldPlan.sessions.flatMap((session) =>
    ALL_ARMS.map((arm) => `${session.profile}-${String(session.replicate)}\t${session.seed}\t${arm}\t600`)));
  assert(fieldReplay.sessions.length === 128 && fieldReplay.sessions.every((row) =>
    fieldKeys.has(`${row.session}\t${row.seed}\t${row.arm}\t${row.hands}`)),
  'The independent field result differs from its registered 32-session plan');
  assert(arenaReplay.frozenPlanSha256 === sha256(freezeBytes), 'Arena result does not match the supplied ablation freeze');
  assert(arenaReplay.completedSessions === 40 && arenaReplay.handsPerPolicy === 12_000,
    'Ablation arena is not the frozen 40 × 300 session sample');
  assert(fieldReplay.handsPerPolicy === 19_200 && fieldReplay.sessions.length === 128,
    'Ablation field is not the frozen 32 × 600 session sample');
  assert(fieldReplay.registeredProtocolSHA256 === freeze.sourceSha256['scripts/open-field/protocol.json'],
    'Ablation field protocol hash differs from the freeze');
  assert(fieldReplay.opponentSHA256 === freeze.sourceSha256['scripts/open-field/opponents.ts'],
    'Ablation field opponent hash differs from the freeze');
  for (const [path, expected] of Object.entries(freeze.sourceSha256)) {
    if (path === 'tagged-public-juryAgents.ts') continue;
    const actual = sha256(await readFile(resolve(root, path)));
    assert(actual === expected, `Ablation source changed after freeze: ${path}`);
  }
  assert(arenaReplay.sourceSha256['reports/open-memory-ablation-1.1.0-v2/runner.ts'] !== undefined,
    'Ablation result does not bind the generated runner source');

  const arenaRows = joinArena(primaryArena, arenaReplay);
  const fieldRows = joinField(primaryField, fieldReplay);
  const report = {
    schemaVersion: 'open-memory-ablation-1.1.0',
    generatedAt: new Date().toISOString(),
    researchQuestion: 'How much do the Open policies’ session outcomes change when their public-response memory is held at its own fixed prior?',
    interpretation: 'This is a synthetic simulation ablation. It is not a human pilot or a claim about human opponents. Every estimate is learned-enabled outcome minus the same agent replay with no observed responses stored.',
    registeredProtocolSha256: sha256(await readFile(resolve(root, 'scripts/open-ablation/protocol.md'))),
    ablationFreezeSha256: sha256(freezeBytes),
    ablationSourceSha256: freeze.sourceSha256,
    inputSha256: {
      primaryArenaResults: sha256(await readFile(resolve(root, 'docs/verification/open-table-1.1.0.json'))),
      primaryFieldResults: sha256(await readFile(resolve(root, 'docs/verification/open-challenge-1.1.0.json'))),
      arenaAblationResults: sha256(mainResultsBytes),
      fieldAblationResults: sha256(fieldResultsBytes),
      arenaFreeze: sha256(freezeBytes),
      analysisSource: sha256(await readFile(resolve(root, 'scripts/open-ablation/analyze.ts'))),
    },
    procedure: {
      onlyDecisionChange: 'The eligible focal response observation is not written to Open memory. All Open decision functions, priors, gates, RNG streams, opponents, deals and hand rules are unchanged.',
      arena: { sessions: 40, handsPerSession: 300, handsPerPolicy: 12_000, profiles: ['station', 'rock', 'maniac', 'solid'] },
      independentField: { sessions: 32, handsPerSession: 600, handsPerPolicy: 19_200, profiles: ['selective', 'caller', 'pressure', 'switch'] },
      exactInputs: 'The registered seed plans and public primary per-session records in docs/verification/open-arena-freeze-1.1.0.json, open-table-1.1.0.json and open-challenge-1.1.0.json.',
      checks: {
        generatedArenaPlanMatchesPrimarySeedList: exactArenaPlan,
        independentFieldMatchesRegisteredSeedPlan: true,
        identicalOrderedDeckDigestForEachSessionAndArm: true,
        fixedSolidControlOutcomesIdentical: true,
        noLearningActionEqualsItsEmptyMemoryCounterfactual: true,
        legalActionsAndZeroSumSettlement: 'Enforced by the unchanged production hand engine during every replay.',
      },
      bootstrap: {
        replicates: BOOTSTRAP_REPLICATES,
        arenaSeed: ARENA_BOOTSTRAP_SEED,
        fieldSeed: FIELD_BOOTSTRAP_SEED,
        family: 'R14, R15 and R16 are each one three-contrast family within its field. The arena and independent field are reported separately.',
        independentUnit: 'A full session, preserving within-session learning in the original comparison.',
        degenerateStudentization: 'Counted explicitly; when a zero-SE resample is centered away from the observed estimate, the nominal interval is flagged as unstable. An all-zero sample is reported as sample identity, not equivalence.',
      },
    },
    arena: analyzeField(arenaRows, ARENA_BOOTSTRAP_SEED),
    independentField: analyzeField(fieldRows, FIELD_BOOTSTRAP_SEED),
  };
  const serialized = JSON.stringify(report, null, 2) + '\n';
  if (privateOutputPath !== null) await writeFile(privateOutputPath, serialized, { flag: 'wx' });
  await writeFile(outputPath, serialized, { flag: replaceOutput ? 'w' : 'wx' });
  process.stdout.write(`Wrote paired memory-ablation analysis for 40 arena and 32 field sessions: ${outputPath}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.stack ?? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
