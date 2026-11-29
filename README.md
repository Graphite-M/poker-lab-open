<h1 align="center"><img src="./docs/media/poker-lab.svg" width="100%" alt="Poker Lab" /></h1>

<p align="center">Play Texas hold’em against LEM R9. See how your bets change its decisions, then review a finished hand with Gemini.</p>

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/?play-table"><img src="./docs/media/open-demo.svg" width="186" height="44" alt="Open live demo" /></a>
  <a href="./src/game/r9/guard.ts"><img src="./docs/media/browse-source.svg" width="182" height="44" alt="Browse source" /></a>
</p>
<p align="center">
  <a href="#try-it-in-three-minutes"><img src="./docs/media/nav-walkthrough.svg" width="132" height="32" alt="Walkthrough" /></a>
  <a href="#how-r9-chooses-a-move"><img src="./docs/media/nav-agents.svg" width="93" height="32" alt="R9 lab" /></a>
  <a href="#measurements"><img src="./docs/media/nav-results.svg" width="98" height="32" alt="Results" /></a>
  <a href="#run-locally"><img src="./docs/media/nav-setup.svg" width="88" height="32" alt="Setup" /></a>
</p>

[![A six-seat Poker Lab table with LEM R9, the community cards and the player’s legal actions.](./docs/media/r9-table.webp)](https://poker-lab-hackathon.web.app/?play-table)

## Try it in three minutes

1. **Compare two styles.** Both copies of R9 hold **7♣ 6♣** on the same river with 20 chips in the pot. Against a fictional player who folded to its three previous pot-sized bets, R9 bets **20**. Against one who called all three, R9 **checks**. Inspect the offers and both moves in the [R9 lab](https://poker-lab-hackathon.web.app/?r9-lab).
2. **Play a hand.** Open **Play Table**. The default table seats six including you. **Players** lets you choose from two to nine. Each preset opponent runs its own R9 locally. A Style Twin uses the playing style saved for that seat.
3. **Review a decision.** Finish a hand, then choose **Review hand**. For a repeatable example, open **Stats → Load demo hands → Jack-four**. Choose your river move and open the review. The source label tells you where the follow-up question came from.

| Compare R9’s decisions | Make a river call | Read its cost |
| :---: | :---: | :---: |
| [![Two R9 decisions on the same cards.](./docs/media/r9-lab.webp)](https://poker-lab-hackathon.web.app/?r9-lab) | ![The practice hand offers Fold or Call 40.](./docs/media/river-price.webp) | ![Calling costs 16 chips on average against the exercise’s stated range.](./docs/media/call-result.webp) |

## How R9 chooses a move

R9 learns from public bets and responses. After the flop, when only R9 and the player remain and R9 can open the betting, it compares checking with legal bet sizes. It considers both the chips at stake now and whether observing the response could change a later decision. Elsewhere it uses its base playing style.

On the river, R9 needs to have seen that player respond to one of its own heads-up river bets before it can replace a base move with an all-in. An all-in already chosen by its base strategy remains legal. Gemini acts as the coach after the hand. [Original R9 decision code](./src/game/r9/guard.ts) · [Play the comparison](https://poker-lab-hackathon.web.app/?r9-lab)

The original six-seat table is included under Apache 2.0. Its public build reproduced all **718 public actions** and every seat’s net result across **48 fixed hands**. Run `pnpm r9-reference` to follow a hand through to the payout. [Six-seat table](./src/game/r9/six-seat/table.ts) · [Replay command](./scripts/r9-reference.ts) · [Replay results](./docs/verification/r9-table-replay.json)

## Measurements

| Question | Result |
| --- | --- |
| What did the river safeguard achieve? | In the original six-seat R9 study, 256 solved check-or-all-in boards were tested with no prior response. The safeguard reduced average loss relative to the best reply from **7.07% to 2.49% of the starting pot**. |
| Does this release make the same decisions there? | Across all **4,096 decisions** on those 256 boards, the public policy matched the original R9 each time. It kept **1,596** base all-ins and blocked **2,500** proposed changes to all-in. [Decision replay](./docs/verification/r9-decision-parity.json) |
| Did R9 win more over whole hands? | On **211,200 paired six-seat deals**, the estimated gain from the safeguard was **+0.16 big blinds per 100 hands**. The 95% interval ran from **−0.07 to +0.39**, leaving the overall gain uncertain. [Study figures](./docs/verification/r9-river.json) |
| Does R9 match in ordinary play? | The public adapter and the original policy chose the same action and amount in **13,315 decisions** across **1,800 synthetic six-seat hands**. Both received the same cards, public actions and random draw for each decision. [Full-hand decision replay](./docs/verification/r9-policy-replay.json) |
| Can the coach run offline? | In the earlier 1.2.1 release, a prepared Chrome Stable profile produced five fresh Gemini Nano answers on each of two origins with both tabs offline. You can run the same five synthetic hands on your own device. [Coach checks and instructions](./docs/COACH.md) |

## Run locally

[Download Poker Lab](https://github.com/Graphite-M/poker-lab-open/releases/download/v1.4.0/Poker-Lab.zip), extract it and follow **PLAY.md**. To build from source, use Node.js 22.12 or newer and pnpm 10.22.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open **http://127.0.0.1:4710/**. Use `pnpm dev` for development, `pnpm test` for the tests and `pnpm lint` for static checks. The table, R9 lab, exercises and rule-book coach run without credentials. Gemini Nano needs a supported Chrome profile with its model installed. Cloud coaching requires Firebase configuration. [Coach setup](./docs/COACH.md) · [Check a build against the live demo](./scripts/verify-demo.mjs)

## Privacy and licensing

Play with practice chips. Completed hands stay in the browser unless you choose to send a decision summary to the cloud coach. You can inspect **What is sent** before deciding. The R9 comparison uses fictional hands and runs on your device. [Source and licenses](./docs/PROVENANCE.md) · [Third-party notices](./NOTICE)

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/?play-table">Play Poker Lab</a> ·
  <a href="./docs/RIVER_PRICE.md">River call exercise</a> ·
  <a href="./docs/SHOWDOWN_PRACTICE.md">Practice hands</a> ·
  <a href="./LICENSE">License</a>
</p>
