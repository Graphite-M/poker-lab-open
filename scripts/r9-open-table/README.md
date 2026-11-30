# R9 Open Table replay from shuffle

This command runs the public R9 agent against five fixed public style agents on the same six-seat deals, once with the cold-river guard and once with only that guard disabled. It starts from a fresh shuffle and replays ordinary legal decisions using the app's public Poker Lab game engine.

The table has one focal R9 seat at seat 0 using the Solid base and its own Macro-R3 learner. The five opposing seats use copies of the selected Rock, Station, Maniac, or Solid style. R9 models seat 1 using its own decision view and public hand logs; no opponent hole cards enter the learner. Stacks reset to 100 big blinds between hands; its learned profile resets only between seed blocks.

## Run it from a clean clone

Use Node 22.12 or later and the checked-in pnpm lockfile:

```sh
pnpm install --frozen-lockfile
pnpm r9:open-table
```

The complete frozen run contains 4 styles × 24 seed blocks × 2,200 matched hands: 211,200 pairs, or 422,400 games. It writes one JSONL row per paired hand and a JSON summary with style-specific and equal-weight four-style confidence intervals across the 24 independent blocks. Each row records the deck-order hash, the two focal R9 results, the target style seat's result, and guard intervention counts. It does not store private cards or send data to a service.

The completed result, four style estimates, confidence intervals, actual overrides, corrected diagnostic count, and reproducible raw-output hash are in [`result.json`](./result.json). The production guard recorded 43 actual overrides. The corrected no-guard diagnostic recorded 39 would-be overrides; its pending bet is tracked only after the same cold-river eligibility check used by the production guard.

The corrected rerun compared 211,200 paired rows with the first frozen output. Every field matched except `unguardedWouldOverride`; 11 rows differed in that diagnostic. The primary results and confidence intervals were exactly unchanged. The first raw run and its runner are preserved as a separate archived copy.

For a second run, choose new output filenames. For example, `pnpm exec tsx scripts/r9-open-table/run.ts --out outputs/r9-open-table/replay.jsonl --summary outputs/r9-open-table/replay.json` preserves the first run. The simulation runs locally without credentials.

## Quick smoke

```sh
pnpm exec tsx scripts/r9-open-table/run.ts --smoke \
  --out outputs/r9-open-table/smoke.jsonl \
  --summary outputs/r9-open-table/smoke-summary.json
```

Smoke uses only the reserved non-score seed `68142999`, with two paired hands per public style. Its results are not part of the full benchmark and its confidence intervals are omitted.

The confidence intervals describe games against these four simulated playing styles. Human performance was outside this study.
