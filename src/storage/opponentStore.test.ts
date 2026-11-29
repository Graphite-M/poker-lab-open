import { afterEach, describe, expect, it } from 'vitest';
import { SAMPLE_POKERSTARS_PACKS, cloneOpponentsFromPokerStars } from '../analysis/opponents';
import {
  DEFAULT_SEAT_AGENTS,
  defaultSeatLineup,
  isDemoTwin,
  loadAdaptiveEnabled,
  loadClonedOpponents,
  loadSeatLineup,
  loadTableSize,
  removeClonedOpponent,
  saveAdaptiveEnabled,
  saveSeatLineup,
  saveTableSize,
  upsertClonedOpponents,
} from './opponentStore';

function installMemoryStorage(): void {
  const data = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (key: string): string | null => data.get(key) ?? null,
      setItem: (key: string, value: string): void => {
        data.set(key, value);
      },
    },
  };
  (globalThis as { window?: unknown }).window = mockWindow;
}

describe('opponentStore', () => {
  afterEach(() => {
    delete (globalThis as { window?: unknown }).window;
  });

  it('falls back safely when browser storage is absent', () => {
    expect(loadClonedOpponents()).toEqual([]);
    expect(loadSeatLineup()).toEqual(DEFAULT_SEAT_AGENTS);
    expect(loadAdaptiveEnabled()).toBe(true);
  });

  it('keeps twins whose shares were never observed', () => {
    installMemoryStorage();
    const [first] = cloneOpponentsFromPokerStars(SAMPLE_POKERSTARS_PACKS[0]?.text ?? '', { source: 'sample_pack', createdAt: 1 }).profiles;
    expect(first).toBeDefined();
    if (first === undefined) return;
    const unseen = { ...first, stats: { ...first.stats, callDownPct: null } };
    expect(upsertClonedOpponents([unseen]).map((entry) => entry.stats.callDownPct)).toEqual([null]);
    expect(loadClonedOpponents()[0]?.stats.callDownPct).toBeNull();
  });

  it('persists, merges, and removes cloned PokerStars opponents', () => {
    installMemoryStorage();
    const pack1 = SAMPLE_POKERSTARS_PACKS[0];
    if (pack1 === undefined) throw new Error('Expected sample pack 1');
    const { profiles } = cloneOpponentsFromPokerStars(pack1.text, { source: 'sample_pack', createdAt: 500 });

    const saved = upsertClonedOpponents(profiles);
    expect(saved).toHaveLength(profiles.length);
    expect(loadClonedOpponents()).toHaveLength(profiles.length);

    const viktor = saved.find((p) => p.name === 'VegasViktor');
    if (viktor === undefined) throw new Error('Expected VegasViktor');
    const updated = upsertClonedOpponents([{ ...viktor, handsObserved: 99, createdAt: 600 }]);
    expect(updated).toHaveLength(profiles.length);
    expect(loadClonedOpponents().find((p) => p.id === viktor.id)?.handsObserved).toBe(99);

    const afterRemove = removeClonedOpponent(viktor.id);
    expect(afterRemove).toHaveLength(profiles.length - 1);
    expect(loadClonedOpponents().some((p) => p.id === viktor.id)).toBe(false);
  });

  it('persists custom 5-seat lineup and adaptive flag cleanly', () => {
    installMemoryStorage();
    const pack1 = SAMPLE_POKERSTARS_PACKS[0];
    if (pack1 === undefined) throw new Error('Expected sample pack 1');
    const viktor = cloneOpponentsFromPokerStars(pack1.text).profiles.find((p) => p.name === 'VegasViktor');
    if (viktor === undefined) throw new Error('Expected VegasViktor');

    const lineup = loadSeatLineup();
    lineup[0] = {
      kind: 'twin',
      twinId: viktor.id,
      name: viktor.name,
      styleLabel: viktor.styleLabel,
      profile: viktor.profile,
    };
    expect(saveSeatLineup(lineup)).toBe(true);
    expect(loadSeatLineup()[0]).toMatchObject({ kind: 'twin', name: 'VegasViktor' });

    expect(saveAdaptiveEnabled(false)).toBe(true);
    expect(loadAdaptiveEnabled()).toBe(false);
  });

  it('remembers the table size independently of saved agents, including seats that sit out', () => {
    installMemoryStorage();
    expect(loadTableSize()).toBe(6);
    expect(saveSeatLineup(defaultSeatLineup(8))).toBe(true);
    for (const players of [2, 9]) {
      expect(saveTableSize(players)).toBe(true);
      expect(loadTableSize()).toBe(players);
      expect(loadSeatLineup()).toHaveLength(8);
    }
    expect(saveTableSize(1)).toBe(false);
    expect(loadTableSize()).toBe(9);
  });

  it('keeps a seated demo twin labelled as synthetic, and still reads lineups saved before the label existed', () => {
    installMemoryStorage();
    const pack = SAMPLE_POKERSTARS_PACKS[0];
    const twin = pack === undefined ? undefined : cloneOpponentsFromPokerStars(pack.text, { source: 'sample_pack' }).profiles[0];
    expect(twin).toBeDefined();
    if (twin === undefined) return;
    const seated = { kind: 'twin' as const, twinId: twin.id, name: twin.name, styleLabel: twin.styleLabel, profile: twin.profile, source: twin.source };
    expect(isDemoTwin(seated)).toBe(true);
    saveSeatLineup([seated, ...DEFAULT_SEAT_AGENTS.slice(1)]);
    expect(loadSeatLineup()[0]).toMatchObject({ kind: 'twin', source: 'sample_pack' });

    const older = { kind: 'twin' as const, twinId: twin.id, name: twin.name, styleLabel: twin.styleLabel, profile: twin.profile };
    saveSeatLineup([older, ...DEFAULT_SEAT_AGENTS.slice(1)]);
    const loaded = loadSeatLineup()[0];
    expect(loaded?.kind).toBe('twin');
    expect(loaded === undefined ? false : isDemoTwin(loaded)).toBe(true);
    expect(isDemoTwin({ ...older, twinId: 'ps-realplayer' })).toBe(false);
  });
});
