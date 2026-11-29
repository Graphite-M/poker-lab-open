import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const generatedDir = resolve(root, 'reports/open-memory-ablation-1.1.0-v2');
const sha256 = (data: string | Buffer): string => createHash('sha256').update(data).digest('hex');

function replaceExactlyOne(source: string, before: string, after: string, label: string): string {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error(`${label}: expected exactly one source match, found ${String(count)}`);
  return source.replace(before, after);
}

async function writeImmutable(path: string, data: string): Promise<void> {
  try {
    const previous = await readFile(path, 'utf8');
    if (previous !== data) throw new Error(`Refusing to overwrite generated source: ${path}`);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      await writeFile(path, data, { flag: 'wx' });
      return;
    }
    throw error;
  }
}

async function main(): Promise<void> {
  const primary = JSON.parse(await readFile(resolve(root, 'docs/verification/open-arena-freeze-1.1.0.json'), 'utf8')) as {
    sourceSha256: Record<string, string>;
    sessions: { id: string; seed: number; group: string; focalProfile: string; replicate: number }[];
  };
  const primaryTable = JSON.parse(await readFile(resolve(root, 'docs/verification/open-table-1.1.0.json'), 'utf8')) as {
    sessions: { sessionId: string; seed: number; arm: string; hands: number; deckSequenceSha256: string }[];
  };
  const primaryField = JSON.parse(await readFile(resolve(root, 'docs/verification/open-challenge-1.1.0.json'), 'utf8')) as {
    sessions: { session: string; seed: number; arm: string; hands: number; deckSequenceSha256: string }[];
  };
  const fieldPlan = JSON.parse(await readFile(resolve(root, 'scripts/open-field/protocol.json'), 'utf8')) as {
    sessions: { profile: string; replicate: number; seed: number }[];
    handsPerSession: number;
  };
  if (primary.sessions.length !== 40 || primaryTable.sessions.length !== 160 || primaryField.sessions.length !== 128) {
    throw new Error('The public primary plans and per-session evidence have unexpected sizes');
  }
  const arms = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'];
  const arenaRows = new Set(primaryTable.sessions.map((row) => `${row.sessionId}\t${row.seed}\t${row.arm}\t${row.hands}`));
  for (const session of primary.sessions) for (const arm of arms) {
    if (!arenaRows.has(`${session.id}\t${session.seed}\t${arm}\t300`)) {
      throw new Error(`Public table result does not match its frozen plan: ${session.id}/${arm}`);
    }
  }
  if (fieldPlan.sessions.length !== 32 || fieldPlan.handsPerSession !== 600) {
    throw new Error('The independent field seed plan changed');
  }
  const fieldRows = new Set(primaryField.sessions.map((row) => `${row.session}\t${row.seed}\t${row.arm}\t${row.hands}`));
  for (const session of fieldPlan.sessions) for (const arm of arms) {
    const id = `${session.profile}-${String(session.replicate)}`;
    if (!fieldRows.has(`${id}\t${session.seed}\t${arm}\t600`)) {
      throw new Error(`Public field result does not match its frozen plan: ${id}/${arm}`);
    }
  }
  const baseSources = [
    'scripts/open-arena.ts',
    'scripts/open-arena/frozen-juryAgents-v1.0.1.ts',
    'src/game/bots.ts',
    'src/game/engine.ts',
    'src/core/cards.ts',
    'src/core/evaluate.ts',
    'src/core/equity.ts',
    'docs/OPEN_ARENA.md',
  ];
  for (const path of baseSources) {
    const expected = primary.sourceSha256[path];
    const actual = sha256(await readFile(resolve(root, path)));
    if (expected !== actual) throw new Error(`Primary freeze source changed: ${path}`);
  }

  let runner = await readFile(resolve(root, 'scripts/open-arena.ts'), 'utf8');
  runner = replaceExactlyOne(runner, "from '../src/core/cards';", "from '../../src/core/cards';", 'Cards import path');
  runner = replaceExactlyOne(runner, "from '../src/game/engine';", "from '../../src/game/engine';", 'Engine import path');
  runner = replaceExactlyOne(runner, "from '../src/game/bots';", "from '../../src/game/bots';", 'Bot import path');
  runner = replaceExactlyOne(
    runner,
    "from './open-arena/frozen-juryAgents-v1.0.1';",
    "from '../../scripts/open-arena/frozen-juryAgents-v1.0.1';",
    'Frozen policy import path',
  );
  runner = replaceExactlyOne(
    runner,
    "const PROTOCOL_PATH = resolve(ROOT, 'docs/OPEN_ARENA.md');",
    "const PROTOCOL_PATH = resolve(ROOT, 'scripts/open-ablation/protocol.md');",
    'Ablation protocol binding',
  );
  runner = replaceExactlyOne(
    runner,
    '  observeOpenAgentAction(memory, view, action, { priceToPot, raiseAvailable: view.legal.canRaise });',
    "  if (memory.observations.length !== 0) throw new Error('Ablation memory unexpectedly changed');\n  void priceToPot;",
    'Only memory-write replacement',
  );
  runner = replaceExactlyOne(
    runner,
    "  if (memory.observations.length !== 1 || memory.observations[0]?.response !== 'raise') {\n    throw new Error('The focal raise was not learned from the captured pre-action bet offer');\n  }",
    "  if (memory.observations.length !== 0) {\n    throw new Error('Ablation self-check found a stored observation');\n  }",
    'Ablation memory self-check',
  );
  runner = replaceExactlyOne(
    runner,
    '  observeOpenAgentAction,\n',
    '',
    'Remove now-unused write import',
  );
  runner = replaceExactlyOne(
    runner,
    "    'scripts/open-arena.ts',",
    "    'reports/open-memory-ablation-1.1.0-v2/runner.ts',",
    'Bind runner source hash',
  );
  runner = replaceExactlyOne(
    runner,
    "    'docs/OPEN_ARENA.md',",
    "    'scripts/open-ablation/protocol.md',\n    'reports/open-memory-ablation-1.1.0-v2/field-runner.ts',\n    'scripts/open-field/run.ts',\n    'scripts/open-field/protocol.json',\n    'scripts/open-field/opponents.ts',\n    'docs/verification/open-arena-freeze-1.1.0.json',\n    'docs/verification/open-table-1.1.0.json',\n    'docs/verification/open-challenge-1.1.0.json',",
    'Bind ablation and field inputs',
  );
  runner = replaceExactlyOne(
    runner,
    "method: 'Matched 6-max sessions; fixed Solid seat baseline; one focal fixed-style player; public 1.0.1 Open source; isolated random streams by hand, seat, and decision ordinal; paired, stratified, session-cluster bootstrap with max-t simultaneous 95% intervals across three contrasts.',",
    "method: 'No-observation fixed-prior ablation; same 6-max policy, engine, public 1.0.1 source, sessions, deals and isolated random streams as the primary arena; the only decision change is that focal responses are not written to Open memory.',",
    'Label the replay',
  );

  let field = await readFile(resolve(root, 'scripts/open-field/run.ts'), 'utf8');
  field = replaceExactlyOne(field, "from '../open-arena';", "from './runner';", 'Field arena import');
  field = replaceExactlyOne(field, "from './opponents';", "from '../../scripts/open-field/opponents';", 'Field opponent import');
  field = replaceExactlyOne(field, "new URL('./protocol.json', import.meta.url)", "new URL('../../scripts/open-field/protocol.json', import.meta.url)", 'Field protocol path');
  field = replaceExactlyOne(field, "new URL('./opponents.ts', import.meta.url)", "new URL('../../scripts/open-field/opponents.ts', import.meta.url)", 'Field source-hash path');

  await mkdir(generatedDir, { recursive: true });
  await writeImmutable(resolve(generatedDir, 'runner.ts'), runner);
  await writeImmutable(resolve(generatedDir, 'field-runner.ts'), field);
  const sessions = primary.sessions.map((session) => `${session.id}\t${session.seed}`).join('\n');
  await writeImmutable(resolve(generatedDir, 'arena-session-binding.tsv'), `${sessions}\n`);
  process.stdout.write(`Generated the one-write ablation runner from frozen base ${primary.sourceSha256['scripts/open-arena.ts']}\n`);
  process.stdout.write(`Runner SHA-256: ${sha256(runner)}\n`);
  process.stdout.write(`Field-runner SHA-256: ${sha256(field)}\n`);
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.stack ?? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
