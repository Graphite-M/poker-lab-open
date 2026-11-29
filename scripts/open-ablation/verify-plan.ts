import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const root = process.cwd();
const output = resolve(root, process.env.OPEN_ARENA_OUT ?? 'reports/open-arena');
const arms = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'];

interface SessionPlan {
  id: string;
  group: string;
  focalProfile: string;
  replicate: number;
  seed: number;
}

async function json<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const [originalPlan, replayPlan, table, field, fieldPlan] = await Promise.all([
    json<{ sessions: SessionPlan[] }>(resolve(root, 'docs/verification/open-arena-freeze-1.1.0.json')),
    json<{ sessions: SessionPlan[]; sourceSha256: Record<string, string> }>(resolve(output, 'freeze.json')),
    json<{ sessions: { sessionId: string; seed: number; arm: string; hands: number }[] }>(resolve(root, 'docs/verification/open-table-1.1.0.json')),
    json<{ sessions: { session: string; seed: number; arm: string; hands: number }[] }>(resolve(root, 'docs/verification/open-challenge-1.1.0.json')),
    json<{ sessions: { profile: string; replicate: number; seed: number }[]; handsPerSession: number }>(resolve(root, 'scripts/open-field/protocol.json')),
  ]);
  const projection = (sessions: SessionPlan[]) => sessions.map(({ id, group, focalProfile, replicate, seed }) =>
    [id, group, focalProfile, replicate, seed]);
  assert(JSON.stringify(projection(originalPlan.sessions)) === JSON.stringify(projection(replayPlan.sessions)),
    'The ablation plan differs from the frozen primary 40-session seed list');
  assert(table.sessions.length === 160, 'The public table result must contain 40 × 4 policy rows');
  assert(field.sessions.length === 128 && fieldPlan.sessions.length === 32 && fieldPlan.handsPerSession === 600,
    'The public field result or 32-session seed plan has an unexpected size');
  const tableRows = new Set(table.sessions.map((row) => `${row.sessionId}\t${row.seed}\t${row.arm}\t${row.hands}`));
  for (const session of originalPlan.sessions) for (const arm of arms) {
    assert(tableRows.has(`${session.id}\t${session.seed}\t${arm}\t300`), `Missing public table pair: ${session.id}/${arm}`);
  }
  const fieldRows = new Set(field.sessions.map((row) => `${row.session}\t${row.seed}\t${row.arm}\t${row.hands}`));
  for (const session of fieldPlan.sessions) for (const arm of arms) {
    const id = `${session.profile}-${String(session.replicate)}`;
    assert(fieldRows.has(`${id}\t${session.seed}\t${arm}\t600`), `Missing public field pair: ${id}/${arm}`);
  }
  assert(replayPlan.sourceSha256['reports/open-memory-ablation-1.1.0-v2/runner.ts'] !== undefined,
    'The ablation freeze does not bind the generated runner');
  assert(replayPlan.sourceSha256['reports/open-memory-ablation-1.1.0-v2/field-runner.ts'] !== undefined,
    'The ablation freeze does not bind the generated field runner');
  process.stdout.write('PASS: 40 arena and 32 field sessions match the published frozen plans and per-session results.\n');
  process.stdout.write('PASS: generated arena and field runner hashes are recorded in the ablation freeze.\n');
}

main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.stack ?? error.message : String(error)) + '\n');
  process.exitCode = 1;
});
