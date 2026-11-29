# Poker Lab 1.2.0 river-price arithmetic check

Date: 2026-11-29

An independent base-10 decimal reference enumerated synthetic poker price states and compared them with the app's local calculation of safe call and fold prices, break-even amounts, default prices, and request validation.

| Measure | Result |
| --- | ---: |
| Synthetic states | 4,323 |
| States with safe alternatives | 3,586 |
| Safe whole-chip prices checked | 434,981 |
| Request probes | 47,498 |
| Differences | 0 |

This checks that the release candidate's calculation matches the stated formula and safety margins. It is not a player pilot, strategy-strength result, win-rate claim, or model-quality benchmark. Only synthetic scenarios were used; there were no people, real hand histories, or external model outputs in this check.
