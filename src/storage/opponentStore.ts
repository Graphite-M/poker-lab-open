import type { ClonedOpponentProfile } from '../analysis/opponents';
import type { StyleId, StyleProfile } from '../game/bots';
import { AGENT_NAME } from '../text/en';
import { readJson, writeJson } from './local';

const OPPONENTS_KEY = 'poker-lab:cloned-opponents';
const LINEUP_KEY = 'poker-lab:sparring-lineup';
const ADAPTIVE_KEY = 'poker-lab:sparring-adaptive';
const SIZE_KEY = 'poker-lab:table-size';

export type SeatAgentConfig =
  | { kind: 'preset'; style: StyleId; name: string }
  | {
      kind: 'twin';
      twinId: string;
      name: string;
      styleLabel: string;
      profile: StyleProfile;
      /** Where the twin came from; a synthetic demo pack stays labelled as one at the table. Absent in lineups saved before. */
      source?: ClonedOpponentProfile['source'];
    };

export const TABLE_SIZES = [2, 3, 4, 5, 6, 7, 8, 9] as const;
export const DEFAULT_TABLE_SIZE = 6;
export const MAX_OPPONENTS = Math.max(...TABLE_SIZES) - 1;

export function validTableSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= MAX_OPPONENTS + 1;
}

export function loadTableSize(): number {
  const saved = readJson(SIZE_KEY);
  return validTableSize(saved) ? saved : DEFAULT_TABLE_SIZE;
}

export function saveTableSize(players: number): boolean {
  return validTableSize(players) && writeJson(SIZE_KEY, players);
}

export const DEFAULT_SEAT_AGENTS: readonly SeatAgentConfig[] = [
  { kind: 'preset', style: 'station', name: `${AGENT_NAME.station} 1` },
  { kind: 'preset', style: 'solid', name: AGENT_NAME.solid },
  { kind: 'preset', style: 'station', name: `${AGENT_NAME.station} 2` },
  { kind: 'preset', style: 'maniac', name: AGENT_NAME.maniac },
  { kind: 'preset', style: 'rock', name: AGENT_NAME.rock },
];

const STYLES: readonly string[] = ['rock', 'station', 'maniac', 'solid'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isStyleId = (value: unknown): value is StyleId => typeof value === 'string' && STYLES.includes(value);
const isShare = (value: unknown): boolean => value === null || isFiniteNumber(value);

/** A seated twin built from a synthetic demo pack (older saved lineups are recognised by the demo id prefix). */
export function isDemoTwin(config: SeatAgentConfig): boolean {
  if (config.kind !== 'twin') return false;
  return config.source === undefined ? config.twinId.startsWith('sample-') : config.source === 'sample_pack';
}

export function cloneSeatAgent(config: SeatAgentConfig): SeatAgentConfig {
  if (config.kind === 'preset') return { ...config };
  return {
    ...config,
    profile: { ...config.profile, enter: { ...config.profile.enter } },
  };
}

export function defaultSeatLineup(count = DEFAULT_TABLE_SIZE - 1): SeatAgentConfig[] {
  const roster: readonly SeatAgentConfig[] = [
    ...DEFAULT_SEAT_AGENTS,
    { kind: 'preset', style: 'solid', name: `${AGENT_NAME.solid} 2` },
    { kind: 'preset', style: 'maniac', name: `${AGENT_NAME.maniac} 2` },
    { kind: 'preset', style: 'rock', name: `${AGENT_NAME.rock} 2` },
  ];
  return roster.slice(0, count).map(cloneSeatAgent);
}

function isStyleProfile(value: unknown): value is StyleProfile {
  if (!isRecord(value) || !isRecord(value.enter)) return false;
  const { enter } = value;
  return (
    isFiniteNumber(enter.early) &&
    isFiniteNumber(enter.middle) &&
    isFiniteNumber(enter.late) &&
    isFiniteNumber(value.raiseEntry) &&
    isFiniteNumber(value.callRaise) &&
    isFiniteNumber(value.reraise) &&
    isFiniteNumber(value.callReraise) &&
    isFiniteNumber(value.valueThreshold) &&
    isFiniteNumber(value.raiseThreshold) &&
    isFiniteNumber(value.callMargin) &&
    isFiniteNumber(value.bluff) &&
    isFiniteNumber(value.betSize)
  );
}

function isClonedOpponentProfile(value: unknown): value is ClonedOpponentProfile {
  if (!isRecord(value) || !isRecord(value.stats)) return false;
  if (typeof value.id !== 'string' || value.id === '') return false;
  if (typeof value.name !== 'string' || value.name === '') return false;
  if (value.source !== 'pokerstars' && value.source !== 'sample_pack') return false;
  if (!isFiniteNumber(value.handsObserved) || value.handsObserved < 0) return false;
  if (typeof value.styleLabel !== 'string' || typeof value.readSummary !== 'string') return false;
  if (!isFiniteNumber(value.createdAt) || !isStyleProfile(value.profile)) return false;
  const { stats } = value;
  return (
    isShare(stats.handsPlayedPct) &&
    isShare(stats.raisedPreFlopPct) &&
    isShare(stats.reRaisePct) &&
    isShare(stats.postFlopBetPct) &&
    isShare(stats.callDownPct) &&
    isShare(stats.avgBetPotPct)
  );
}

function isSeatAgentConfig(value: unknown): value is SeatAgentConfig {
  if (!isRecord(value) || typeof value.name !== 'string' || value.name === '') return false;
  if (value.kind === 'preset') return isStyleId(value.style);
  if (value.kind === 'twin') {
    return (
      typeof value.twinId === 'string' &&
      value.twinId !== '' &&
      typeof value.styleLabel === 'string' &&
      (value.source === undefined || value.source === 'pokerstars' || value.source === 'sample_pack') &&
      isStyleProfile(value.profile)
    );
  }
  return false;
}

/** Loads saved cloned PokerStars opponents from browser storage. */
export function loadClonedOpponents(): ClonedOpponentProfile[] {
  const raw = readJson(OPPONENTS_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter(isClonedOpponentProfile);
}

/** Persists the list of cloned PokerStars opponents. */
export function saveClonedOpponents(opponents: readonly ClonedOpponentProfile[]): boolean {
  return writeJson(OPPONENTS_KEY, opponents);
}

/** Merges newly cloned profiles into browser storage by id, updating duplicates cleanly. */
export function upsertClonedOpponents(incoming: readonly ClonedOpponentProfile[]): ClonedOpponentProfile[] {
  const byId = new Map<string, ClonedOpponentProfile>();
  for (const existing of loadClonedOpponents()) byId.set(existing.id, existing);
  for (const next of incoming) byId.set(next.id, next);
  const merged = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name));
  saveClonedOpponents(merged);
  return merged;
}

/** Removes a cloned opponent by id and returns the updated stored list. */
export function removeClonedOpponent(id: string): ClonedOpponentProfile[] {
  const filtered = loadClonedOpponents().filter((entry) => entry.id !== id);
  saveClonedOpponents(filtered);
  return filtered;
}

/** Includes saved agents in seats that are sitting out at the selected table size. */
export function loadSeatLineup(): SeatAgentConfig[] {
  const raw = readJson(LINEUP_KEY);
  if (!Array.isArray(raw) || !validTableSize(raw.length + 1) || !raw.every(isSeatAgentConfig)) {
    return defaultSeatLineup();
  }
  return raw.map(cloneSeatAgent);
}

/** Older five-opponent lineups use the same seat indices. */
export function saveSeatLineup(lineup: readonly SeatAgentConfig[]): boolean {
  if (!validTableSize(lineup.length + 1)) return false;
  return writeJson(LINEUP_KEY, lineup);
}

/** Loads whether online session adaptation is enabled (defaults to true). */
export function loadAdaptiveEnabled(): boolean {
  const raw = readJson(ADAPTIVE_KEY);
  return typeof raw === 'boolean' ? raw : true;
}

/** Persists whether online session adaptation is enabled. */
export function saveAdaptiveEnabled(enabled: boolean): boolean {
  return writeJson(ADAPTIVE_KEY, enabled);
}
