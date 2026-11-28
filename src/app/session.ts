import { createRng, type Rng } from '../core/cards';

function freshSeed(): number {
  try {
    const buffer = new Uint32Array(1);
    crypto.getRandomValues(buffer);
    return buffer[0] ?? 1;
  } catch {
    return Date.now() >>> 0;
  }
}

/** One random stream for the whole visit: deals, agent decisions and trainer questions. */
export const sessionRng: Rng = createRng(freshSeed());
