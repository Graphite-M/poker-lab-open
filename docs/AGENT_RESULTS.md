# Six-seat agent results

On November 29, 2026, three Open agents and the fixed Solid strategy played the same deals in two separately registered fields. All used 100-big-blind stacks, 5/10 blinds and a rotating dealer. Each learning agent started every session with empty memory and could observe the public responses of the player in seat one. The tested strategy always occupied seat two.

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

## How to read the results

Each row gives the net result of one seat in big blinds per 100 deals. The paired differences keep the full deck, button, other seats and their decision random streams matched. The 95% intervals resample complete learning sessions within each opponent style and account for three comparisons in each field. An interval spanning zero leaves the direction uncertain. The two fields have different opponents and are reported separately.

The memory count compares the chosen opening bet with the same agent acting with empty memory at that exact decision, using the same cards and randomness. A count of zero means the recorded observations never changed the resulting opening bet on those visited states. It says nothing about changes in the predicted probabilities that left the action the same. Timing is measured in a local Node process and excludes the diagnostic comparison.

These are simulations against disclosed opponents. They measure the tested seat’s return and behavior. They do not measure learner improvement or tournament strength against people or external poker engines.

## Reproduce

From a full clone, install the dependencies in the README and run the following commands. Each command writes to a new results directory. Use `OPEN_ARENA_OUT` for a different table results directory, or pass a directory as the final argument to the additional-field command.

```sh
pnpm exec tsx scripts/open-arena.ts freeze
pnpm exec tsx scripts/open-arena.ts run
pnpm exec tsx scripts/open-field/run.ts
```

[Registered table protocol](OPEN_ARENA.md) · [Table seeds and source hashes](verification/open-arena-freeze-1.1.0.json) · [Additional field protocol and seeds](../scripts/open-field/protocol.json) · [Additional opponents](../scripts/open-field/opponents.ts)
