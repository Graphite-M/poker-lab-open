# Macro R3 source attribution

The R3 learner, decision-game solver, and minimax routine in this directory are adapted from **LEM Poker Lite Macro R3 3.0.0-r3**, Copyright 2026 Jakub Paciorkowski, licensed under Apache License 2.0. See the adjacent `LICENSE` file.

The R3 learner remains the source of the macro action. Its imports now bind to this application's public game primitives, and its completed-hand replay accepts the actual table size for 2–9 seats. The port removes redundant TypeScript assertions and checks that each base bet has a target amount before offering it as an option. The historical LEM Poker Lite R9 cold-river guard in `../guard.ts` is the original implementation published under Apache License 2.0 by its owner on 2026-11-29. See `../ATTRIBUTION.md` for the source and adaptation notes.

The shared game primitives are from the public Poker Lab source and are separately covered by the application license. This attribution does not grant additional rights to any unrelated material.
