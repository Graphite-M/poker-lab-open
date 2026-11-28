import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { syntheticDemoHistory } from '../src/analysis/demoHistory';

/** Writes the synthetic demo hand history to docs/, where the README and the Gemini Nano test point. */
const target = fileURLToPath(new URL('../docs/synthetic-demo-hand-history.txt', import.meta.url));
writeFileSync(target, syntheticDemoHistory());
process.stdout.write(`Wrote ${target}\n`);
