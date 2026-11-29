import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Reuse the registered tables with the installed game's policy and its optional bet audit enabled.
const fromRoot = (path) => pathToFileURL(resolve(path)).href;
const readJSON = async (path) => JSON.parse(await readFile(path, 'utf8'));
const frozen = await readJSON('docs/verification/open-arena-freeze-1.1.0.json');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const base = await readFile('scripts/open-arena.ts', 'utf8');
if (sha(base) !== frozen.sourceSha256['scripts/open-arena.ts']) throw new Error('Expected the registered runner');
const oldImport = "from './open-arena/frozen-juryAgents-v1.0.1'";
const oldDecision = 'action = decideOpenAgent(armVersion(arm), view, rng, memory);';
for (const token of [oldImport, oldDecision]) {
  if (base.split(token).length !== 2) throw new Error('Unexpected runner structure');
}
const runner = base
  .replace(/from '\.\.\/(src\/[^']+)'/g, (_, path) => `from '${fromRoot(path + '.ts')}'`)
  .replace(oldImport, `from '${fromRoot('src/game/juryAgents.ts')}'`)
  .replace(oldDecision, 'action = decideOpenAgent(armVersion(arm), view, rng, memory, () => {});');

await mkdir('reports', { recursive: true });
const runDir = await mkdtemp(resolve('reports/release-replay-'));
await writeFile(resolve(runDir, 'arena.mts'), runner, { flag: 'wx' });
const liveHash = sha(await readFile('src/game/juryAgents.ts'));
const child = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/replay-release-check.mjs', runDir, liveHash], { stdio: 'inherit' });
if (child.error) throw child.error;
if (child.status !== 0) throw new Error('Release replay failed');
process.stdout.write('All session arms matched. Receipt: ' + resolve(runDir, 'result.json') + '\n');
