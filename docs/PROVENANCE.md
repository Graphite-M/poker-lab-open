# Source and licenses

This release assembles the Apache-licensed Poker Lab application and three new Open agents for the hackathon. It has its own release history.

| Part | Origin and scope |
| --- | --- |
| Hold’em rules, evaluator, local practice, completed-hand coach and synthetic exercises | Poker Lab’s application. The source snapshot used for the edition is [1a59d59](https://github.com/Graphite-M/poker-lab/tree/1a59d59d195510e478d10935894334bbe124d99f). The original Play Table integration predates the separate research table. |
| R14 Open | New source using public observations to predict fold, call and raise responses at different prices. |
| R15 Open | New online neural network with its initialization and training update written in the source. It learns during simulated play and requires no downloaded weights. |
| R16 Open | New source for estimating responses with limited evidence. |
| Hand Coach | Firebase AI Logic calls the configured local or cloud model. It selects an exercise focus and can propose an alternative bet on eligible river hands. Local application code checks the choice and the bet, calculates the chip values and supplies the answer. |
| Optional benchmark opponent | The offline external-field check uses a port of the MIT-licensed PyPokerEngine tutorial strategy. The port and its notice are in the verification directory. It is separate from the five opponents at the practice table. [MIT notice](../scripts/verification/open-external-field/PYPOKERENGINE-MIT-LICENSE.md) |
| Third-party software and assets | Package versions are pinned in the lockfile. Static notices, including font and icon licenses, ship with the game. The production build also writes package notices under `licenses/`. |

Apache 2.0 covers the application, the three Open implementations and their source in this edition. The historical R14, R15 and R16 strategy implementations, research tables and trained weights are separate works and were not used as inputs to the new implementations. The Open names describe the three approaches. Each uses the shared open Poker Lab game library. This release includes synthetic practice hands.

## Compare the release with the demo

Use Node.js and pnpm as described in the README. From a clean checkout, run `pnpm build`, then `node scripts/verify-demo.mjs`. The verifier fetches the demo homepage and every file in the local build and compares their SHA-256 hashes. Use the same release that is deployed and the lockfile. On localhost you can play the same game with the same exercises. The host and browser profile determine which Gemini routes are available.

For release 1.2.1 on November 29, 2026, we built the game from a fresh anonymous clone of `91f1a44`. All 713 tests passed. The build, the public demo and the downloaded ZIP served the same homepage and all 19 game files. The ZIP is 507,407 bytes and includes local play instructions. [Release file hashes and ZIP checksum](verification/release-1.2.1.json)

We also selected each Open agent on the local and public tables in Chrome Dev. From the same shuffled deck, each pair produced the same cards, legal choices and actions. [Three paired table runs](verification/hosted-cloud-and-table-1.2.1.json)

For release 1.2.0 on November 29, 2026, the public tag and a fresh anonymous clone of commit `2ab7c18` passed 710 tests. The source build and the extracted, anonymously downloaded ZIP both served the same homepage and all 19 game files as the public demo. The download is 506,121 bytes. [Release file hashes and ZIP checksum](verification/release-1.2.0.json)

For release 1.1.0 on November 29, 2026, an anonymous clone of commit `3421303` passed 693 tests. All 19 compiled files and the homepage matched the public game. The 503,241-byte ZIP downloaded without a GitHub account and contained the same 19 files plus **PLAY.md**. [Release file hashes and ZIP checksum](verification/release-1.1.0.json)

Using Chrome Dev 160.0.8171.0, we selected each of the three Open agents on both copies, dealt the same cards and completed the same action. The local and hosted dialogs kept keyboard focus inside Table Seats and Style Twins and restored focus on close. At widths of 320, 390 and 1440 px the tested legal actions were visible and a tap in each button’s center targeted its label. [Paired game and keyboard checks](verification/table-replay-1.1.0.json)

For release 1.0.1 on November 28, 2026, a fresh GitHub clone built all 19 release files with identical SHA-256 hashes to the public demo, including the home page, JavaScript, styles, fonts, exercises and license files. The prebuilt ZIP downloaded without a GitHub login and contained the same 19 files plus **PLAY.md**. [File hashes and ZIP digest](verification/release-1.0.1.json) · [Fixed-deal agent check](verification/agent-check.json)

In Chrome Dev, each Open agent was selected once on the local build and once on the public site. On the next hand, both copies displayed the same active agent at the five seats, dealt the same cards, offered the same legal actions to the player and finished the hand after the same fold. [Three paired replays](verification/table-replay-1.0.1.json)
