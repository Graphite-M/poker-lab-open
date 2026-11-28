import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

// Run from the repository root after pnpm build.
const origin = 'https://poker-lab-hackathon.web.app';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const files = [];
async function checkDirectory(relative) {
  for (const entry of await readdir(join('dist', relative), { withFileTypes: true })) {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      await checkDirectory(name);
    } else if (entry.isFile()) {
      const url = origin + '/' + name.split('/').map(encodeURIComponent).join('/');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) });
      const expected = digest(await readFile(join('dist', name)));
      const actual = digest(new Uint8Array(await response.arrayBuffer()));
      files.push({ name, status: response.status, expected, actual, matches: response.ok && actual === expected });
    }
  }
}
await checkDirectory('');
const root = await fetch(origin + '/', { redirect: 'error', signal: AbortSignal.timeout(20000) });
const rootMatches = root.ok && digest(new Uint8Array(await root.arrayBuffer())) === digest(await readFile('dist/index.html'));
const matches = rootMatches && files.length > 0 && files.every((file) => file.matches);
process.stdout.write(JSON.stringify({ origin, rootMatches, matches, files }, null, 2) + '\n');
if (!matches) process.exitCode = 1;
