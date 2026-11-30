# Source and licenses

| Part | Source |
| --- | --- |
| Local table and practice | The Apache-licensed Poker Lab application supplies the hold’em rules, card evaluator, practice table, completed-hand coach and synthetic exercises. |
| LEM Poker Lite R9 | The original decision policy uses the Macro R3 core, the acting seat’s own cards and public betting observations. The [game adapter](../src/game/r9/agent.ts) calls that policy for the table and comparison. The [original six-seat table](../src/game/r9/six-seat) is included for reference and replay. [Upstream attribution](../src/game/r9/macro-r3/ATTRIBUTION.md) · [River replay](verification/r9-decision-parity.json) |
| Practice data | The project generates its 1,400 turn and river exercises with its own evaluator and synthetic opponent assumptions. [Method and generator](SHOWDOWN_PRACTICE.md) |
| Gemini | Firebase AI Logic calls the configured device or cloud model to choose a follow-up for a completed hand. The app checks proposed amounts and calculates the chip values. [Coach setup and verification](COACH.md) |
| Libraries, icons and fonts | Versions are pinned in the lockfile. The [static notices](../public/licenses) ship with the game. The production build also includes notices for bundled dependencies. |

The application and the LEM Poker Lite R9 implementation in this repository use [Apache License 2.0](../LICENSE). The grant applies to the code distributed in this release. See the [copyright and dependency notices](../NOTICE).

The reference table preserves the original six-seat lineup, adaptation detector and seeded deal order. The interactive table uses the same decision rule with the chosen seat styles, two to nine players and a completed-hand coach. Identical decision inputs can be replayed across the two integrations.

## Compare your build with the demo

From the matching release tag, run `pnpm install --frozen-lockfile`, `pnpm build` and `node scripts/verify-demo.mjs`. The verifier downloads the anonymous public demo and checks the SHA-256 of its homepage and every local build file. The Firebase host supplies its own public web configuration. Local builds can use the same game and exercises without a cloud account.
