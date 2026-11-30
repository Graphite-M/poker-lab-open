<h1 align="center"><img src="./docs/media/poker-lab.svg" width="100%" alt="Poker Lab with LEM Poker Lite R9" /></h1>

<p align="center">Play Texas hold’em against LEM Poker Lite R9. See how your bets change its decisions, then review a finished hand with Gemini.</p>

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/?play-table"><img src="./docs/media/open-demo.svg" width="186" height="44" alt="Open live demo" /></a>
  <a href="./src/game/r9/guard.ts"><img src="./docs/media/browse-source.svg" width="182" height="44" alt="Browse source" /></a>
</p>
<p align="center">
  <a href="#try-it-in-three-minutes"><img src="./docs/media/nav-walkthrough.svg" width="132" height="32" alt="Walkthrough" /></a>
  <a href="#how-lem-poker-lite-r9-chooses-a-move"><img src="./docs/media/nav-agents.svg" width="169" height="32" alt="LEM Poker Lite R9" /></a>
  <a href="#measurements"><img src="./docs/media/nav-results.svg" width="98" height="32" alt="Results" /></a>
  <a href="#run-locally"><img src="./docs/media/nav-setup.svg" width="88" height="32" alt="Setup" /></a>
</p>

[![A six-seat Poker Lab table with LEM Poker Lite R9, the community cards and the player’s legal actions.](./docs/media/r9-table.webp)](https://poker-lab-hackathon.web.app/?play-table)

## Try it in three minutes

1. **Compare two styles.** Open the [LEM Poker Lite R9 comparison](https://poker-lab-hackathon.web.app/?r9-lab). The agent holds **7♣ 6♣** on the river with 20 chips in the pot. It bets **20** against a player who folded to its last three pot-sized bets. Against a player who called all three, it **checks**. You can inspect both betting histories.
2. **Play a hand.** Open **Play Table**. The default table seats six including you. **Players** lets you choose from two to nine. On a phone, **Compare two styles** and **Agents** are just below the hand number. Use **Agents** to choose your opponents. Each preset runs its own copy of LEM Poker Lite R9 on your device. A Style Twin uses the playing style saved for that seat.
3. **Review a decision.** Finish a hand, then choose **Review hand**. For a repeatable example, open **Stats → Load demo hands → Jack-four**. Choose your river move and open the review. The source label tells you where the follow-up question came from.

| Compare two styles | Make a river call | Read its cost |
| :---: | :---: | :---: |
| [![LEM Poker Lite R9 bets 20 or checks on the same cards after two different betting histories.](./docs/media/r9-lab.webp)](https://poker-lab-hackathon.web.app/?r9-lab) | ![The practice hand offers Fold or Call 40.](./docs/media/river-price.webp) | ![Calling costs 16 chips on average against the exercise’s stated range.](./docs/media/call-result.webp) |

<a name="how-r9-chooses-a-move"></a>

## How LEM Poker Lite R9 chooses a move

LEM Poker Lite R9 learns from public bets and responses. After the flop, when only the agent and the player remain and the agent can open the betting, it compares checking with legal bet sizes. It considers both the chips at stake now and whether observing the response could change a later decision. Elsewhere it uses its base playing style.

On the river, the agent must see that player respond to one of its own heads-up river bets before it can change a base move to an all-in. An all-in already chosen by its base strategy remains legal. Gemini acts as the coach after the hand. [LEM Poker Lite R9 decision code](./src/game/r9/guard.ts) · [Play the comparison](https://poker-lab-hackathon.web.app/?r9-lab)

The original six-seat table is included under Apache 2.0. Its public build reproduced all **718 public actions** and every seat’s net result across **48 fixed hands**. Run `pnpm r9-reference` to follow a hand through to the payout. [Six-seat table](./src/game/r9/six-seat/table.ts) · [Replay command](./scripts/r9-reference.ts) · [Replay results](./docs/verification/r9-table-replay.json)

## Measurements

| Question | Result |
| --- | --- |
| What did the river safeguard achieve? | On 256 river boards where the agent could check or go all-in and had never seen its opponent answer a river bet, the original study found that the safeguard reduced average loss relative to the best move from **7.07% to 2.49% of the starting pot**. Solving all 256 boards again and replaying all 4,096 choices gave **7.05% to 2.48%**. Three boards admit equally good strategies with different values for an unplayed bet. [Repeat the river calculation](./scripts/r9-study/solver/README.md) |
| Does this release make the same decisions there? | Across all **4,096 decisions** on those 256 boards, the public policy matched the original LEM Poker Lite R9 each time. It kept **1,596** base all-ins and blocked **2,500** proposed changes to all-in. [Decision replay](./docs/verification/r9-decision-parity.json) |
| Did the river safeguard win more over whole hands? | In the original **211,200 paired six-seat deals**, the safeguard gained **0.16 big blinds per 100 hands** (95% interval **−0.07 to +0.39**). On **211,200 new paired deals** against four public styles, it lost **0.03** (95% interval **−0.23 to +0.18**). Both intervals include zero. [Original study](./scripts/r9-study/README.md) · [New six-seat experiment](./scripts/r9-open-table/README.md) |
| Does the app make the same decisions in ordinary play? | The public adapter and the original policy chose the same action and amount in **13,315 decisions** across **1,800 synthetic six-seat hands**. Both received the same cards, public actions and random draw for each decision. [Full-hand decision replay](./docs/verification/r9-policy-replay.json) |
| Can the coach run offline? | On 1.4.1, Chrome Stable produced five fresh Gemini Nano answers while the tab was offline. The app accepted all five. On 1.4.2 the test profile reported Nano unavailable before the batch could start. The local rule-book coach also works in the downloaded game. [Coach checks and instructions](./docs/COACH.md) |

<a name="reproduce-the-r9-results"></a>

### Reproduce the LEM Poker Lite R9 results

After installing the dependencies below, run `pnpm r9:replay` to repeat the river choices, full-hand decisions and table payouts. Run `pnpm r9:study` to recalculate the original study figures from the included synthetic data. The four opponent strategies from the original full-hand study are private. With `pnpm r9:open-table` you can play the new comparison from the shuffle using the four public styles. It saves each pair of results and the confidence intervals. [Decision checks](./scripts/r9-replay/protocol.md) · [Original study inputs](./scripts/r9-study/README.md) · [Six-seat experiment](./scripts/r9-open-table/README.md)

## Run locally

[Download Poker Lab](https://github.com/Graphite-M/poker-lab-open/releases/latest/download/Poker-Lab.zip), extract it and follow **PLAY.md**. To build from source, use Node.js 22.12 or newer and pnpm 10.22.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open **http://127.0.0.1:4710/**. Use `pnpm dev` for development, `pnpm test` for the tests and `pnpm lint` for static checks. The table, LEM Poker Lite R9 comparison, exercises and rule-book coach run without credentials. Gemini Nano needs a supported Chrome profile with its model installed. Cloud coaching requires Firebase configuration. [Coach setup](./docs/COACH.md) · [Check a build against the live demo](./scripts/verify-demo.mjs)

## Privacy and licensing

Full hand histories stay in your browser. When the coach starts on the public demo, Firebase signs the browser in anonymously and checks the app and its configuration. This can happen before you share a hand or request a plan.

- **Review one hand.** You can inspect **What is sent** before choosing **Send hand details to the cloud**. The summary includes the cards and amounts for one decision, which may identify the hand.
- **Get a study plan.** In **Stats**, **Totals sent to the cloud** shows the hand, decision, mistake and practice totals that the coach can receive when you request a plan. A saved plan in Firestore is tied to your anonymous ID. Its record contains the plan text, source, model name if present, time, hand count, percentage of decisions matching the plan and mistake totals. A rule-book plan can also be saved. The page shows whether saving succeeded. Opening the study-plan view checks Firestore for recent plans under that ID, before you request a new plan. [Stored fields](./src/coach/sessionReview.ts) · [Access rules](./firestore.rules)

Poker Lab uses practice chips. The agent comparison uses fictional hands and runs on your device. [Source and licenses](./docs/PROVENANCE.md) · [Third-party notices](./NOTICE)

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/?play-table">Play Poker Lab</a> ·
  <a href="./docs/RIVER_PRICE.md">River call exercise</a> ·
  <a href="./docs/SHOWDOWN_PRACTICE.md">Practice hands</a> ·
  <a href="./LICENSE">License</a>
</p>
