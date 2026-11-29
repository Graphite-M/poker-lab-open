# Six-seat agent results

## R16 Open 1.3.0

After the flop, when at least two opponents remain and R16 Open is active, it deals every live opponent's cards from the same deck. It opens a value bet at 40% estimated pot share. To call, it requires 30 percentage points above the price of the call, plus the existing adjustment for an overbet. Raises and occasional bluffs still follow the shared policy. The response model used to size an opening bet still predicts how one opponent will respond.

We tried 30 pairs of thresholds on 38,400 six-seat deals per pair. Five finalists played a separate 76,800 deals each. We fixed one pair before the final 307,200 deals per policy. None of the three sets shared a shuffle seed. The control was the R16 Open shipped in 1.2.1. Learning was enabled for both policies. This comparison measures the combined change in equity calculation and thresholds.

| Final opponents | R16 Open 1.2.1 (bb/100) | R16 Open 1.3.0 (bb/100) | Difference and paired 95% interval |
| --- | ---: | ---: | --- |
| Built-in table profiles | +57.22 | +65.63 | +8.42 [+6.20, +10.59] |
| Separately implemented synthetic profiles | +102.66 | +121.99 | +19.32 [+15.82, +22.86] |
| Equal mix, primary result | +79.94 | +93.81 | **+13.87 [+11.82, +15.96]** |

The cards, seats, dealer and each seat’s decision random streams were paired. The player model reset between 600-hand sessions. We resampled paired sessions 20,000 times within eight opponent groups. Both policies played with 100-big-blind stacks, blinds of 5/10 and zero rake. These results apply to the tested simulated opponents.

On Apple M4 in Node.js 26.4.0, overall decision p95 rose from 19.250 to 20.208 µs (+4.98%). The release limit was +10% across all decisions. Among active R16 decisions after the flop with two or more opponents, p95 rose from 41.584 to 46.083 µs (+10.82%). The timing includes the table's empty-memory bet audit and excludes interface animation.

Recompute the winnings, confidence interval and both latency measurements with `pnpm exec tsx docs/verification/recompute-r16-multiway.mts`. [Paired session returns and decision time histograms](verification/r16-multiway-1.3.0.json)

## Earlier Open agents

On November 29, 2026, three Open agents and the fixed Solid strategy played the same deals in two separately registered fields. All used 100-big-blind stacks, 5/10 blinds and a rotating dealer. Each learning agent started every session with empty memory and could observe the public responses of the player in seat one. The tested strategy always occupied seat two.

The runs use the decision code frozen from [v1.0.1](https://github.com/Graphite-M/poker-lab-open/blob/5807d3dc435917b8eab30f532e5a0f0fbb239775/src/game/juryAgents.ts). Release 1.1.0 adds a second calculation to show the bet with empty memory after a hand. The timing below covers the frozen decision function on Apple M4 with Node 26.4.0. It excludes this extra display calculation and browser rendering.

We then replayed all 124,800 hand executions with the [released 1.1.0 agent](https://github.com/Graphite-M/poker-lab-open/blob/3421303ec373965ed2e10ef843114d0ef1639579/src/game/juryAgents.ts) and the extra calculation enabled. All 288 session-and-strategy records matched on decks, winnings, decision counts, learning events and size-change counts. R16 Open’s p95 was 19.17 µs and 19.37 µs in the two fields. To repeat this historical check, use the v1.2.1 checkout and run `node scripts/replay-release.mjs`. [Exact-release results and timings](verification/policy-replay-1.1.0.json)

## Table profiles

40 sessions of 300 deals per strategy against the included table profiles.

| Strategy | Net bb/100 | Difference from Solid, simultaneous 95% interval | Decision p50 / p95 (µs) | Opening bets changed by memory |
| --- | ---: | --- | ---: | ---: |
| Fixed Solid | +40.10 | Reference | 0.12 / 18.96 | — |
| R14 Open | +49.26 | +9.15 [+2.76, +15.54] | 0.13 / 19.25 | 12 / 260 |
| R15 Open | +50.02 | +9.92 [+3.70, +16.14] | 0.13 / 19.17 | 20 / 260 |
| R16 Open | +48.91 | +8.81 [+2.56, +15.05] | 0.13 / 19.13 | 0 / 260 |

[Per-session results and counters](verification/open-table-1.1.0.json)

## Additional opponents

32 sessions of 600 deals per strategy against separately written synthetic opponents. In eight sessions the observed player switched from the calling style to the aggressive style at hand 301.

| Strategy | Net bb/100 | Difference from Solid, simultaneous 95% interval | Decision p50 / p95 (µs) | Opening bets changed by memory |
| --- | ---: | --- | ---: | ---: |
| Fixed Solid | +92.10 | Reference | 0.17 / 19.46 | — |
| R14 Open | +102.16 | +10.06 [+5.26, +14.86] | 0.17 / 19.92 | 121 / 735 |
| R15 Open | +102.93 | +10.84 [+6.28, +15.40] | 0.17 / 19.92 | 103 / 730 |
| R16 Open | +103.72 | +11.62 [+6.52, +16.72] | 0.17 / 19.87 | 10 / 726 |

[Per-session results and counters](verification/open-challenge-1.1.0.json)

## What did the observations contribute?

After the two main runs, we repeated every deal with each Open agent keeping its own initial response estimates throughout the session. Everything else stayed the same. The difference below is the change in seat winnings when the agent could learn from its opponent. The two-sided 95% intervals cover the three comparisons within each field.

| Agent | Table profiles, learned minus frozen (bb/100) | Additional opponents, learned minus frozen (bb/100) |
| --- | ---: | ---: |
| R14 Open | +0.35 [−2.18, +2.87] | −1.89 [−6.34, +2.56] |
| R15 Open | +0.02 [−0.90, +0.94] | −0.50 [−4.10, +3.10] |
| R16 Open | 0.00 in every one of 40 sessions | −0.17 [−0.88, +0.53] |

The gains over Solid were already present with the agents’ starting bet-sizing rules. R16’s observed responses changed winnings in 7 of 32 sessions in the additional field. Neither field established an extra gain from learning. In the table field, only 7 sessions each had a nonzero change for R14 and R15. Three R14 bootstrap resamples had zero estimated spread at a different center, which limits the precision of that interval. [Session differences and statistical checks](verification/open-memory-1.1.0.json) · [Replay with observations switched off](../scripts/open-ablation/README.md)

## How to read the results

Each row gives the net result of one seat in big blinds per 100 deals. The paired differences keep the full deck, button, other seats and their decision random streams matched. The 95% intervals resample complete learning sessions within each opponent style and account for three comparisons in each field. An interval spanning zero leaves the direction uncertain. The two fields have different opponents and are reported separately.

The memory count compares the chosen opening bet with the same agent acting with empty memory at that exact decision, using the same cards and randomness. A count of zero means the recorded observations never changed the resulting opening bet on those visited states. It says nothing about changes in the predicted probabilities that left the action the same. Timing is measured in a local Node process and excludes the diagnostic comparison.

These are simulations against disclosed opponents. They measure the tested seat’s return and behavior. They do not measure learner improvement or tournament strength against people or external poker engines.

## One external opponent

The four strategies played 24 new sessions of 300 deals each. The other seats held HonestPlayer from PyPokerEngine and four fixed Poker Lab profiles. HonestPlayer estimates its chance of winning against five random hands. It calls or folds and never raises. This checks play at a table containing an independently published strategy. [Original strategy](https://github.com/ishikota/PyPokerEngine/blob/a52a048a15da276005eca4acae96fb6eeb4dc034/docs/sources/tutorial/estimate_card_strength.md)

| Agent | Net bb/100 | Difference from Solid (simultaneous 95% interval) |
| --- | ---: | --- |
| Solid | 53.46 | Reference |
| R14 Open | 55.71 | +2.25 [−5.51, +10.01] |
| R15 Open | 55.45 | +2.00 [−5.38, +9.37] |
| R16 Open | 56.18 | +2.73 [−4.78, +10.24] |

All three intervals include zero. R16 learned from 675 public responses, but its memory changed zero of the 4,598 actions compared with its empty-memory decision. These counts cover the registered comparison points. They differ from the opening-bet counts used in the other two fields.

A second replay used the exact decision implementation shared by releases 1.1.0 and 1.2.0. It matched all 13,795 Open agent decisions from the original run, including the bet sizes. All 96 strategy-session results and deck hashes matched as well. Its measured decision p95 was 49.7 µs for R14, 50.3 µs for R15 and 49.0 µs for R16. These timings cover the tested agent's decision function, separately from the external opponent. [Session results and source versions](../scripts/verification/open-external-field/trial-manifest-v1.0.1.json) · [Exact decision replay](../scripts/verification/open-external-field/trial-manifest-v1.2.0-shadow.json)

## One external opponent that raises

Each strategy played 24 sessions of 300 six-player hands. The tested agent faced the published System 7 offline strategy and four Poker Lab profiles. The four arms received identical decks and button positions. System 7's own equity simulations used independent randomness. In a separate check, it returned seven different decisions across 16 repetitions of the same input. [System 7 source used in the test](https://github.com/quantarmyz/system7-poker-arena/tree/6d2d3c11553b227177975f7754f23dc761b57eb5)

| Strategy | Net bb/100 | Difference from Solid (simultaneous 95% interval) | Tested agent's decision p95 |
| --- | ---: | --- | ---: |
| Solid | 8.75 | Reference | 22.5 µs |
| R14 Open | 44.69 | +35.94 [+22.79, +49.10] | 37.0 µs |
| R15 Open | 45.70 | +36.95 [+23.26, +50.65] | 41.0 µs |
| R16 Open | 48.58 | +39.84 [+25.36, +54.31] | 36.3 µs |

These intervals compare each complete strategy with Solid in this particular mix of opponents. They leave open how the three agents compare with each other. At the decisions where we compared an agent with its own empty-memory choice, R14 changed its bet in 51 of 705 cases, R15 in 56 of 706 and R16 in 0 of 701. A follow-up replay to isolate R16's memory stopped after one session because the external strategy's actions diverged. The extra winnings attributable to R16's memory in this field remain unknown.

An initial run stopped before any arm finished because an external fractional bet could not be represented in whole chips. We fixed rounding to the nearest chip before examining any session result and kept all four strategies and all 24 seeds. To verify the table, run `pnpm exec tsx docs/verification/recompute-system7-raising.mts`. The script recomputes the means and intervals from the 24 session records. [Session results, versions and test conditions](verification/system7-raising-24-session-summary.json)

## Reproduce the earlier tables

From a full clone checked out at v1.2.1, install the dependencies in the README and run the following commands. Each command writes to a new results directory. Use `OPEN_ARENA_OUT` for a different table results directory, or pass a directory as the final argument to the additional-field command.

```sh
pnpm exec tsx scripts/open-arena.ts freeze
pnpm exec tsx scripts/open-arena.ts run
pnpm exec tsx scripts/open-field/run.ts
```

To replay the external field, first check the MIT-licensed HonestPlayer port against fixed card examples. The short replay checks one session. Omit `--first-session` for all 24 sessions. Each run compares all four strategies with the published deck hashes and scores, using a tolerance of 0.01 bb/100 for decimal rounding.

```sh
pnpm exec tsx scripts/verification/open-external-field/verify-port.ts
pnpm exec tsx scripts/verification/open-external-field/replay.ts --first-session
```

[Registered table protocol](OPEN_ARENA.md) · [Table seeds and source hashes](verification/open-arena-freeze-1.1.0.json) · [Additional field protocol and seeds](../scripts/open-field/protocol.json) · [Additional opponents](../scripts/open-field/opponents.ts)
