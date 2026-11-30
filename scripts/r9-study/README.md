# Recalculate the LEM Poker Lite R9 study results

This folder contains a small, self-contained way to regenerate the 256 public river cases and recompute the published paired statistics from compact synthetic summaries.

## What this reproduces

The public case generator recreates 256 deterministic board-and-hero inputs from 32 seeds (`53701001` through `53701032`), with eight cases per seed. It emits only the board, hero cards, seed, and case indexes. The generator was checked against the archived synthetic deals: all 256 board/hero pairs match. It does not generate, reveal, or save rival cards.

The river statistic is recomputed from a compact per-board table with 16 paired decisions per board. The cost for each decision was recorded as `max(check value, shove value) - value of chosen action`; each board row stores only the mean cost for each policy and small action-change counts. The script averages the paired difference across eight boards per seed, then computes a two-sided 95% t interval across the 32 seed blocks. This recomputes the historical cost summary; the separate action and solver replays below verify decisions and rebuild the river games.

The six-seat statistic uses 96 anonymous paired records: 24 frozen blocks, four numeric pair labels per block, and 2,200 matched hands in each pair. The original source has 192 arm-level payout vectors. Those were decoded locally to prepare this fixture; the public file retains only each hand's guarded-minus-baseline net payout as a gzip-compressed array of 2,200 signed little-endian 32-bit integers, plus each arm's chip total. The public runner decodes **211,200 paired hand differences**, checks their sums against the two totals, and recalculates both BB/100 values. Those pairs represent **422,400 source arm-hands**. The source reports 422,400 zero-sum checks; the kit checks this metadata's coverage but cannot independently recompute zero sum from one seat's payouts alone. It averages the four paired differences within each block and computes the two-sided 95% t interval across the 24 blocks.

For any record, base64-decode `deltaGzipBase64`, gunzip the bytes, and read `hands` signed 32-bit little-endian values. Each element is `guarded net chips − baseline net chips` for that same hand. The decoded vector must sum to `pairedDeltaNetChips`, and adding that total to `baselineNetChips` must equal `guardedNetChips`. Convert an arm's total to BB/100 as `netChips / 10 / hands × 100`; convert the paired difference the same way using the delta total.

The guard-specific counter is present in all 96 guarded-session rows. The reaggregation sums **31 prevented cold shoves**, with at least one such intervention in 26 sessions, and records **1,240 observed river responses**. Both counters have 96/96 session coverage.

The payout fixture contains no hand histories, card data, opponent names, or private policy code. It recomputes each paired per-hand net difference, but cannot replay the underlying deals or actions.

## Reproduce

Run these commands from the repository root:

```sh
pnpm exec tsx scripts/r9-study/river-cases.mts
pnpm exec tsx scripts/r9-study/aggregate-r9-study.mts --verify-published
pnpm exec tsx scripts/r9-study/verify-r9-study.mts
```

The first command creates the deterministic case fixture and manifest. If the fixture already exists, it checks that the bytes match instead of replacing it. The second command decodes the 96 compressed payout-difference arrays, recomputes both estimates and checks them against `docs/verification/r9-river.json` within `1e-12`; that file is a comparison target, not the data used in the calculation. The third command checks deterministic generation, per-pair decompression, payout totals, counter coverage, and aggregate parity.

## Recomputed results

| Sample | Estimate | 95% interval | Independent units |
| --- | ---: | ---: | ---: |
| River cost reduction, as a fraction of the starting pot | 0.0457077026 | [0.0321633311, 0.0592520742] | 32 seed blocks |
| Six-seat difference, guarded minus baseline, BB/100 | 0.1561553030 | [-0.0730704184, 0.3853810245] | 24 blocks |

The river input represents 256 boards and 4,096 paired decision records. The six-seat input represents 96 paired session cells and 211,200 paired hands. These counts do not change the interval unit: the river interval is across 32 blocks and the table interval is across 24 blocks.

For the full separate checks, see the [public action replay](../r9-replay/protocol.md) and [river LP replay](solver/README.md). The action replay evaluates 256 × 16 agent choices. The LP replay rebuilds and solves 256 synthetic river games. Some games have multiple valid equilibria, so alternative counterfactual EVs can differ even when the game value agrees; no new aggregate cost is asserted here from those alternative values.

## Input integrity

The card and evaluator source hashes are recorded in `fixtures/river-cases-v1.manifest.json`. The fixed aggregate inputs carry SHA-256 values in the result produced by the aggregator. All inputs are generated synthetic practice-chip results; they contain no player data or credentials.
