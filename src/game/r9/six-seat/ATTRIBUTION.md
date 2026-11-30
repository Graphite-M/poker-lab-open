# Source attribution

`table.ts` is adapted from the original LEM Poker Lite R9 six-seat session, Copyright 2026 Jakub Paciorkowski, licensed under Apache License 2.0. The session logic and API version are preserved. Import paths bind to this repository's Apache-2.0 game primitives and to the shared cold-river guard in `../guard.ts`. The public completed-hand result also exposes `nets`, the per-seat net payouts provided by the existing hand recorder. These are the changes to the table source.

`detector.ts` is from LEM Poker Lite Macro R3 3.0.0-r3, Copyright 2026 Jakub Paciorkowski, under Apache License 2.0. It is used by the original LEM Poker Lite R9 profile monitor. The shared guard's Macro-R3 learner attribution is in `../macro-r3/ATTRIBUTION.md`.

The repository `LICENSE` contains the Apache License 2.0. To replay fixed synthetic hands, run `pnpm exec tsx scripts/r9-reference.ts --seed 90517 --hands 6` from the repository root. The example emits only player cards, public board, shown showdown cards, public actions, and public net payouts.
