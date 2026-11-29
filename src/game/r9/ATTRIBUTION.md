# R9 source attribution

The historical LEM table R9 guard in `guard.ts` is the original implementation published under Apache License 2.0 by its owner on 2026-11-29. The published copy preserves the decision and observation logic; only imports were changed to package-relative paths, and an optional `seatCount` argument is forwarded to Macro-R3 so tables with 2–9 seats use the correct history size. Omitting `seatCount` keeps the original six-seat behavior. The exact historical source SHA-256 is recorded in the local policy-parity receipt.

The Macro-R3 learner and minimax solver in `macro-r3/` are adapted from **LEM Poker Lite Macro R3 3.0.0-r3**, Copyright 2026 Jakub Paciorkowski, under Apache License 2.0. Their source changes are limited to binding imports to this public app's primitives, accepting the actual table size in history replay, and strict-build compatibility. See `macro-r3/ATTRIBUTION.md` and the adjacent `LICENSE`.

The app-facing `createR9Agent()` wrapper keeps the licensed guard as the only live policy and exposes only action-level trace fields and public aggregate counters. It does not expose the guard's internal learner trace, private cards, equity values, model beliefs, or hidden outcomes.
