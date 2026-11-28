import { isHandRecord, type HandRecord } from '../game/record';

/**
 * Saved hands live in the browser's own database (IndexedDB), on this computer only, next to the
 * coach's saved answers for them. Version 2 added the answers store; version 1 data is kept.
 */

const DATABASE_NAME = 'poker-lab';
const DATABASE_VERSION = 2;
const STORE_NAME = 'hands';
const ANSWER_STORE = 'coachAnswers';
type StoreName = typeof STORE_NAME | typeof ANSWER_STORE;

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('This browser has no local database'));
      return;
    }
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
      if (!request.result.objectStoreNames.contains(ANSWER_STORE)) {
        request.result.createObjectStore(ANSWER_STORE, { keyPath: 'handId' });
      }
    };
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('The local database could not be opened'));
    };
  });
}

async function withStore<Result>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<Result> | undefined,
  name: StoreName = STORE_NAME,
): Promise<Result | undefined> {
  const database = await openDatabase();
  try {
    return await new Promise<Result | undefined>((resolve, reject) => {
      const transaction = database.transaction(name, mode);
      const request = work(transaction.objectStore(name));
      transaction.oncomplete = () => {
        resolve(request?.result);
      };
      transaction.onerror = () => {
        reject(transaction.error ?? new Error('The local database rejected the change'));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('The local database aborted the change'));
      };
    });
  } finally {
    database.close();
  }
}

/** Adds hands, replacing any saved earlier under the same id. */
export async function saveHands(records: readonly HandRecord[]): Promise<void> {
  await withStore('readwrite', (store) => {
    for (const record of records) store.put(record);
    return undefined;
  });
}

/** All saved hands, oldest first. */
export async function loadHands(): Promise<HandRecord[]> {
  const rows = await withStore<unknown[]>('readonly', (store) => store.getAll());
  return (rows ?? []).filter(isHandRecord).sort((a, b) => a.playedAt - b.playedAt);
}

/** Deletes every saved hand and every coach answer saved for them. */
export async function clearHands(): Promise<void> {
  await withStore('readwrite', (store) => store.clear());
  await withStore('readwrite', (store) => store.clear(), ANSWER_STORE);
}

/** The coach answer saved for one hand, as stored; the caller checks its shape. */
export async function loadCoachAnswer(handId: string): Promise<unknown> {
  return withStore<unknown>('readonly', (store) => store.get(handId), ANSWER_STORE);
}

/** Saves one coach answer under its hand id, replacing an older one. */
export async function saveCoachAnswer(entry: { handId: string }): Promise<void> {
  await withStore('readwrite', (store) => store.put(entry), ANSWER_STORE);
}
