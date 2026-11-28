import { parseSolverLibrary, type SolverLibrary } from '../trainer/solver';

const LIBRARY_URL = `${import.meta.env.BASE_URL}showdown-drills.json`;

/** What went wrong: the app did not answer, the file is not there, or the file cannot be used. */
export type LoadFailure = 'unreachable' | 'missing' | 'invalid';

/** A failed load. The message is the technical detail; the screen shows words chosen by `failure`. */
export class SolverLibraryError extends Error {
  readonly failure: LoadFailure;

  constructor(failure: LoadFailure, detail: string) {
    super(detail);
    this.name = 'SolverLibraryError';
    this.failure = failure;
  }
}

const detailOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

let loaded: SolverLibrary | null = null;
let pending: Promise<SolverLibrary> | null = null;

async function fetchLibrary(): Promise<SolverLibrary> {
  let response: Response;
  try {
    response = await fetch(LIBRARY_URL);
  } catch (error) {
    throw new SolverLibraryError('unreachable', detailOf(error));
  }
  if (!response.ok) throw new SolverLibraryError('missing', `status ${String(response.status)}`);

  let content: unknown;
  try {
    content = await response.json();
  } catch {
    // A server that falls back to the page itself answers a missing file with HTML.
    throw new SolverLibraryError('missing', 'the answer is not JSON');
  }
  try {
    loaded = parseSolverLibrary(content);
  } catch (error) {
    throw new SolverLibraryError('invalid', detailOf(error));
  }
  return loaded;
}

/** The solved questions, if this visit has already loaded them. */
export function loadedSolverLibrary(): SolverLibrary | null {
  return loaded;
}

/**
 * The solved questions shipped with the app, fetched once per visit.
 * A failed attempt is forgotten, so asking again tries again.
 */
export function loadSolverLibrary(): Promise<SolverLibrary> {
  pending ??= fetchLibrary().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
