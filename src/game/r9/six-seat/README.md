# LEM Poker Lite R9 · six-seat reference

This folder contains the original LEM Poker Lite R9 six-seat session entry. It uses the public Apache-2.0 game engine, the original adaptive profile, and the shared cold-river guard. It deals fresh 1,000-chip stacks, uses 5/10 blinds, and keeps opponent cards hidden unless they are shown at showdown.

Run the deterministic public example from the repository root:

```sh
pnpm exec tsx scripts/r9-reference.ts --seed 90517 --hands 6
```

The JSON output contains the player's cards, public board, shown cards, complete public action log, and each seat's net payout. The example's player follows a fixed rule: check when possible, otherwise call.

The session methods are exported from `./index.ts`. Call `startSession`, advance with `currentState` and `chooseLegalAction`, pass the completed public evidence to `updateProfile`, and continue with `startNextHand`.

Apache-2.0 source attribution and the exact adaptation made for this public entry are in `ATTRIBUTION.md`.
