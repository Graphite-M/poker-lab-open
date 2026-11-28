import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearCoachChecks,
  coachCheckGroup,
  getCoachChecksSnapshot,
  recordCoachCheck,
  subscribeCoachChecks,
  summarizeCoachChecks,
} from './coachChecks';

let storageHandlers: ((event: StorageEvent) => void)[] = [];

function localStore(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  };
}

describe('per-hand first checks', () => {
  beforeEach(() => {
    storageHandlers = [];
    vi.stubGlobal('window', {
      localStorage: localStore(),
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'storage' && typeof listener === 'function') storageHandlers.push(listener as (event: StorageEvent) => void);
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'storage' && typeof listener === 'function') {
          storageHandlers = storageHandlers.filter((handler) => handler !== listener);
        }
      },
    });
    clearCoachChecks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps one first result per hand and reports correct answers over answered tries', () => {
    expect(coachCheckGroup('table-1', 'table')).toBe('table');
    expect(coachCheckGroup('demo-queen-five', 'imported')).toBe('synthetic');
    expect(coachCheckGroup('import-1', 'imported')).toBe('imported');

    expect(recordCoachCheck({ handId: 'table-1', at: 1, group: 'table', kind: 'answered', action: 'call', correct: false })).toMatchObject({
      saved: true,
      alreadyRecorded: false,
    });
    expect(recordCoachCheck({ handId: 'table-1', at: 2, group: 'table', kind: 'skipped', action: null, correct: null })).toMatchObject({
      saved: true,
      alreadyRecorded: true,
    });
    recordCoachCheck({ handId: 'demo-queen-five', at: 3, group: 'synthetic', kind: 'answered', action: 'fold', correct: true });
    recordCoachCheck({ handId: 'import-1', at: 4, group: 'imported', kind: 'skipped', action: null, correct: null });
    recordCoachCheck({ handId: 'solver-spot:001-0-5', at: 5, group: 'solver', kind: 'answered', action: 'allin', correct: false });
    expect(recordCoachCheck({ handId: 'solver-spot:001-0-5', at: 6, group: 'solver', kind: 'answered', action: 'fold', correct: true })).toMatchObject({
      saved: true,
      alreadyRecorded: true,
    });

    expect(summarizeCoachChecks(getCoachChecksSnapshot())).toEqual({
      table: { answered: 1, correct: 0, skipped: 0 },
      imported: { answered: 0, correct: 0, skipped: 1 },
      synthetic: { answered: 1, correct: 1, skipped: 0 },
      solver: { answered: 1, correct: 0, skipped: 0 },
    });
  });

  it('keeps solver check history separate from the 1,000 hand first-attempt window', () => {
    for (let index = 0; index < 1001; index += 1) {
      recordCoachCheck({
        handId: `table-${String(index)}`,
        at: index,
        group: 'table',
        kind: 'answered',
        action: 'fold',
        correct: true,
      });
    }
    recordCoachCheck({ handId: 'solver-spot:one', at: 1100, group: 'solver', kind: 'answered', action: 'call', correct: false });

    const entries = getCoachChecksSnapshot();
    expect(entries.filter((entry) => entry.group === 'table')).toHaveLength(1000);
    expect(entries.find((entry) => entry.handId === 'solver-spot:one')).toMatchObject({ group: 'solver', correct: false });
    expect(summarizeCoachChecks(entries).table).toEqual({ answered: 1000, correct: 1000, skipped: 0 });
  });

  it('preserves another tab\'s latest result when this tab writes its next hand', () => {
    const sharedStore = window.localStorage;
    const tabA = { localStorage: sharedStore };
    const tabB = { localStorage: sharedStore };
    vi.stubGlobal('window', tabA);
    recordCoachCheck({ handId: 'tab-a-1', at: 1, group: 'table', kind: 'answered', action: 'call', correct: false });

    // A second tab writes using the shared browser store, without delivering the storage event yet.
    const prior = JSON.parse(sharedStore.getItem('poker-lab:coach-checks:v1') ?? '[]') as unknown[];
    vi.stubGlobal('window', tabB);
    sharedStore.setItem(
      'poker-lab:coach-checks:v1',
      JSON.stringify([...prior, { handId: 'tab-b-1', at: 2, group: 'imported', kind: 'skipped', action: null, correct: null }]),
    );

    // Tab A's in-memory snapshot is stale; recordCoachCheck must use the shared persisted list.
    vi.stubGlobal('window', tabA);
    recordCoachCheck({ handId: 'tab-a-2', at: 3, group: 'table', kind: 'answered', action: 'fold', correct: true });
    expect(JSON.parse(sharedStore.getItem('poker-lab:coach-checks:v1') ?? '[]')).toMatchObject([
      { handId: 'tab-a-1' },
      { handId: 'tab-b-1' },
      { handId: 'tab-a-2' },
    ]);
    expect(getCoachChecksSnapshot().map((entry) => entry.handId)).toEqual(['tab-a-1', 'tab-b-1', 'tab-a-2']);
  });

  it('notifies open reviews when another tab records or clears a check', () => {
    const changed = vi.fn();
    const unsubscribe = subscribeCoachChecks(changed);
    const sharedStore = window.localStorage;
    sharedStore.setItem(
      'poker-lab:coach-checks:v1',
      JSON.stringify([{ handId: 'tab-b-1', at: 2, group: 'table', kind: 'skipped', action: null, correct: null }]),
    );
    for (const handler of storageHandlers) handler({ key: 'poker-lab:coach-checks:v1' } as StorageEvent);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(getCoachChecksSnapshot().map((entry) => entry.handId)).toEqual(['tab-b-1']);

    sharedStore.removeItem('poker-lab:coach-checks:v1');
    for (const handler of storageHandlers) handler({ key: 'poker-lab:coach-checks:v1' } as StorageEvent);
    expect(changed).toHaveBeenCalledTimes(2);
    expect(getCoachChecksSnapshot()).toEqual([]);
    unsubscribe();
    expect(storageHandlers).toHaveLength(0);
  });

  it('removes private hand IDs when hand checks are explicitly deleted', () => {
    recordCoachCheck({ handId: 'private-hand-id', at: 1, group: 'imported', kind: 'skipped', action: null, correct: null });
    expect(getCoachChecksSnapshot().map((entry) => entry.handId)).toEqual(['private-hand-id']);
    expect(clearCoachChecks()).toBe(true);
    expect(getCoachChecksSnapshot()).toEqual([]);
  });
});
