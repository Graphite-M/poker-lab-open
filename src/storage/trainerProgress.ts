import { parseProgress, type Progress } from '../trainer/progress';
import { readJson, writeJson } from './local';

const PROGRESS_KEY = 'poker-lab:trainer-progress';

/** The trainer's scores as this browser holds them; a fresh start when nothing readable is stored. */
export function loadTrainerProgress(): Progress {
  return parseProgress(readJson(PROGRESS_KEY));
}

/** Stores the scores. Returns false when the browser refused, for example because storage is blocked or full. */
export function saveTrainerProgress(progress: Progress): boolean {
  return writeJson(PROGRESS_KEY, progress);
}
