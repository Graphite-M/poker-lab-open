import type { FirebaseApp } from 'firebase/app';
import { addDoc, collection, getDocs, getFirestore, limit, orderBy, query, serverTimestamp } from 'firebase/firestore';
import type { ReviewDocument } from './sessionReview';

/**
 * Study plans in Firestore, under the anonymous user: users/{uid}/pokerReviews/{id}.
 * Loaded on demand, so the Firestore SDK is fetched only when a plan is saved or read.
 */

export const REVIEWS_COLLECTION = 'pokerReviews';

/** Saves one study plan under the signed-in anonymous user. */
export async function saveReview(app: FirebaseApp, userId: string, review: ReviewDocument): Promise<string> {
  const saved = await addDoc(collection(getFirestore(app), 'users', userId, REVIEWS_COLLECTION), {
    ...review,
    createdAt: serverTimestamp(),
  });
  return saved.id;
}

export interface SavedReview {
  id: string;
  summary: string;
  steps: string[];
  createdAt: number | null;
}

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');

const isTimestampLike = (value: unknown): value is { toMillis: () => number } =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'toMillis') === 'function';

/** The latest saved study plans of the signed-in user, newest first. Rows of the wrong shape are skipped. */
export async function loadReviews(app: FirebaseApp, userId: string, count: number): Promise<SavedReview[]> {
  const snapshot = await getDocs(
    query(collection(getFirestore(app), 'users', userId, REVIEWS_COLLECTION), orderBy('createdAt', 'desc'), limit(count)),
  );
  return snapshot.docs.flatMap((row) => {
    const data: unknown = row.data();
    if (typeof data !== 'object' || data === null) return [];
    const summary: unknown = Reflect.get(data, 'summary');
    const steps: unknown = Reflect.get(data, 'steps');
    const createdAt: unknown = Reflect.get(data, 'createdAt');
    if (typeof summary !== 'string' || !isStringArray(steps)) return [];
    return [{ id: row.id, summary, steps, createdAt: isTimestampLike(createdAt) ? createdAt.toMillis() : null }];
  });
}
