# LEM Poker Lite R9 replay commands

Run these from the public Poker Lab checkout after installing its locked dependencies.

## Production wrapper replay

```sh
pnpm exec tsx scripts/r9-replay/policy-replay.ts
```

Creates 60 deterministic 6-max sessions: 12 per public profile, 30 hands per session. At every agent turn it passes the same view, base action, public history, and already-drawn strategy variate to `createR9Agent()` and `createGuardedLearner()`. The matching action drives the shared table. This checks app-wrapper and guard parity, including action amounts, across 1,800 hands. It does not evaluate poker strength.

The script prints cold and warm river guard coverage and the production source hashes. Its seeds and FNV-1a/Mulberry32 stream labels are included in output.

## Six-seat trajectory replay

```sh
pnpm exec tsx scripts/r9-replay/table-replay.ts
```

Replays four seeded sessions of twelve hands each through the public six-seat LEM Poker Lite R9 implementation. It hashes each complete public session record, including public actions, shown showdown cards, and per-seat net payouts, and compares those fingerprints with the owner-licensed historical game records. The fixture contains only SHA-256 fingerprints and seeds. The public replay does not import the historical research source or read archived aggregate counts as inputs. It checks 48 hands, action records, and zero-sum payouts.

The historical source SHA and owner Apache-2.0 grant are recorded in `fixtures/six-seat-trajectory-hashes.json`.

## River decision replay

```sh
pnpm exec tsx scripts/r9-replay/decision-replay.ts
```

Uses the 256 public hero-hand/board cases and manifest from `scripts/r9-study/fixtures/river-cases-v1.jsonl`. It creates each legal 100-chip-pot river view from those visible cards and runs the original 16 deterministic trials for each case. With `b` as `block`, `k` as `index`, and `r` from 0 through 15:

```text
key = (imul(seed, 0x6c8e9cf5) ^ imul(k+1, 0x297a2d39) ^ imul(r+1, 0x45d9f3b)) >>> 0
base action RNG = createRng(key)
agent selector variate = createRng((key ^ 0x5bd1e995) >>> 0)()
```

The script checks 4,096 decisions against historical one-bit action-class fingerprints. It reports their SHA-256 values, 1,596 kept base all-ins, 2,500 cold R3 all-in proposals prevented by the guard, and wrapper-to-guard action parity. It computes every base/guard decision from the public case cards and stated seeds; prior totals are only checked after replay. The fixture contains the fingerprints, not the historical keys, traces, hidden cards, or outcomes.

To also export per-board R3 and guard shove counts, pass an output path:

```sh
pnpm exec tsx scripts/r9-replay/decision-replay.ts --board-counts=/path/to/public-board-counts.json
```

This writes 256 ordered rows with `block`, `index`, `unguardedShoves`, `guardedShoves`, and `trials`. `unguardedShoves` counts direct `createLearner('r3')` all-in actions; `guardedShoves` counts the production `createR9Agent()` selected all-in actions. Both use the same 16 trial variates per board; `trials` is 16 shared trials, not 16 per policy. The `block`/`index` map to `b`/`k`, with `seed = 53701001 + block` and `r = 0..15`. These are action counts only; the export contains no hidden cards or payoff/EV calculations. Without the flag, stdout and files are unchanged.
