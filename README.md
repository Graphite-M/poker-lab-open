<h1 align="center"><img src="./docs/media/poker-lab.svg" width="100%" alt="Poker Lab" /></h1>

<p align="center">Play Texas hold’em against local agents, review a finished hand with Gemini, and see what a river call costs in chips.</p>

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/"><img src="./docs/media/open-demo.svg" width="186" height="44" alt="Open live demo" /></a>
  <a href="./src/game/juryAgents.ts"><img src="./docs/media/browse-source.svg" width="182" height="44" alt="Browse source" /></a>
</p>
<p align="center">
  <a href="#try-it-in-three-minutes"><img src="./docs/media/nav-walkthrough.svg" width="132" height="32" alt="Walkthrough" /></a>
  <a href="#the-three-open-agents"><img src="./docs/media/nav-agents.svg" width="93" height="32" alt="Agents" /></a>
  <a href="#measurements"><img src="./docs/media/nav-results.svg" width="98" height="32" alt="Results" /></a>
  <a href="#run-locally"><img src="./docs/media/nav-setup.svg" width="88" height="32" alt="Setup" /></a>
</p>

[![The six-seat R16 Open table. You hold jack-ten of clubs and face a 225-chip bet on a five-ace-five flop.](./docs/media/play-table.webp)](https://poker-lab-hackathon.web.app/)

## Try it in three minutes

1. **Make a river decision.** On your first visit, choose **Call 40**. The pot holds 140 chips after the bet. Against the range in this exercise, your estimated share of the pot after calling is 13%. Calling costs **16 chips on average** compared with folding.
2. **Review a finished hand.** Open **Stats → Load demo hands → Jack-four**. Choose your river move, then **Review hand**. Here the call costs 400 with 915 already in the pot. You need about 30% to break even. Your estimated share against the exercise’s range is about 1%.
3. **See where the coach’s question came from.** Read the source above the follow-up question. In **King-eight**, Gemini can also suggest a different river bet. Poker Lab checks the amount and calculates whether the new price changes your decision. If you choose cloud coaching, **What is sent** lets you inspect the details first.

| Read the river | See the cost of calling | Choose a table opponent |
| :---: | :---: | :---: |
| ![The practice board shows 140 chips in the pot and 40 to call.](./docs/media/river-price.webp) | ![After Call 40, the exercise explains the 16-chip average loss.](./docs/media/call-result.webp) | ![The Compare agents panel explains all three playing styles.](./docs/media/compare-agents.webp) |

## The three Open agents

At **Play Table**, **Players** counts everyone, including you. Choose two for heads-up play or up to nine for a full table. The default is six. Changes take effect on the next hand. Open **Compare agents** to see the differences. Keep the same policy across hands to carry its observations forward.

| Agent | How it learns from your play |
| --- | --- |
| **R14 Open** | Counts how often you fold, call or raise. Your responses to similar bet sizes carry the most weight. |
| **R15 Open** | Updates a small neural network as you play. It uses the bet size and the betting round to predict your response. |
| **R16 Open** | Starts with a default prediction. As it sees more responses at similar prices, it gives your pattern more weight. Repeated calls lower its estimate that you will raise. |

Each agent sees its own cards and public actions. It uses what it learns to size an opening bet after the flop when you can still respond. It models one opponent’s response, even at a larger table. With two or more opponents still in the hand, R16 Open deals their cards together to estimate its share of the pot. It uses that estimate to decide when to call or bet. After a hand with a qualifying bet, the table shows the actual size alongside the size the same agent would have chosen with empty memory. [Read the agent code](./src/game/juryAgents.ts)

## Measurements

| What was tested | What happened |
| --- | --- |
| Does R16 Open learn from repeated calls? | After 240 calls at a price of 25 chips into a pot of 20, its estimated chance of a raise fell from **8.00% to 1.68%**. Reproduce it with `pnpm exec tsx scripts/agent-check.ts`. |
| How does R16 Open 1.3.0 play in multiway pots? | On **307,200 matched six-seat deals** it gained **13.87 big blinds per 100 hands** over the previous R16 Open (95% interval **+11.82 to +15.96**). Its overall decision p95 went from **19.25 to 20.21 µs** on Apple M4. [Results and test conditions](./docs/AGENT_RESULTS.md#r16-open-130) |
| Do the earlier agents win more chips than Solid? | In release 1.2.1, all three beat the fixed **Solid** strategy in two six-seat simulations on matched deals. R16 Open gained **8.81** and **11.62 big blinds per 100 hands**. It also beat Solid with learning switched off. Its observations changed its bet in **0 of 260** and **10 of 726** opportunities. These runs leave the gain from learning itself unresolved. |
| How did release 1.2.1 do against outside strategies? | Against one outside strategy, all three agents’ intervals for the gain over Solid included zero. In a field with an outside opponent who raises, all three earned more than Solid. R16 Open’s observations changed its bet in **0 of 701** opportunities there. [Full results and replay instructions](./docs/AGENT_RESULTS.md) |
| Does the coach work offline? | After warm-up, Chrome Stable returned **5 of 5 fresh Gemini Nano answers** on the public site with the tab offline and zero network requests. A local build also returned **5 of 5**. These checks measure coach operation. A learning benefit for human players has yet to be measured. [Device, cloud and rule-book results](./docs/COACH.md) |

## Run locally

[Download Poker Lab](https://github.com/Graphite-M/poker-lab-open/releases/latest/download/Poker-Lab.zip), extract it and follow **PLAY.md**. To build from source, use Node.js 22.12 or newer and pnpm 10.22. Run these commands from a fresh clone.

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open **http://127.0.0.1:4710/**. Use `pnpm dev` for development, `pnpm test` for the test suite and `pnpm lint` for static checks. The table, exercises and rule-book coach work without credentials. Gemini Nano needs a compatible Chrome profile with its model installed. Cloud coaching requires Firebase configuration. [Coach setup](./docs/COACH.md) · [Verify a build against the live demo](./scripts/verify-demo.mjs)

## Privacy and licensing

Play with practice chips or study a completed hand. You can play without an account. Completed hands stay in your browser unless you choose to send one decision summary to the cloud coach. Cards and amounts can identify a hand even when names are omitted.

The application, all three Open agents and the 1,400 original exercises use Apache 2.0. External components retain their own licenses. [Source and licenses](./docs/PROVENANCE.md) · [Third-party notices](./NOTICE)

<p align="center">
  <a href="https://poker-lab-hackathon.web.app/">Play Poker Lab</a> ·
  <a href="./docs/RIVER_PRICE.md">River call exercise</a> ·
  <a href="./docs/SHOWDOWN_PRACTICE.md">Practice hands</a> ·
  <a href="./LICENSE">License</a>
</p>
