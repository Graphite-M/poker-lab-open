# Poker Lab

Learn when a river call loses chips. Play hold’em against one to eight local agents, review a completed hand with Gemini, and try the same decision with different cards. The game uses play chips and opens without a player account.

<a href="https://poker-lab-hackathon.web.app/"><img src="./docs/media/open-demo.svg" width="170" height="42" alt="Open live demo" /></a>
<a href="./src/game/juryAgents.ts"><img src="./docs/media/browse-source.svg" width="164" height="42" alt="Browse source" /></a>

[Walkthrough](#try-it-in-three-minutes) · [Agent results](docs/AGENT_RESULTS.md) · [Coach results](docs/COACH.md) · [Local setup](#run-locally)

[![The six-handed R16 Open table on a seven, ace and eight flop, with 35 chips in the pot.](docs/media/open-agents.png)](https://poker-lab-hackathon.web.app/)

## Try it in three minutes

1. On a first visit, choose **Call 40**. Under this exercise’s stated range, calling loses **16 chips on average** compared with folding.
2. Choose **Stats → Load demo hands**, then the fictional **Jack-four** hand. Make your river decision and choose **Review hand**. There are 915 chips in the pot and the call costs 400, so you need about 30% to break even. The estimated win share against this exercise’s range is about 1%.
3. Read the source above the follow-up question. On this hand Gemini can pick a question about the decision. For a second example, open **King-eight**. Here Gemini can propose a different river bet in chips. Poker Lab checks the size and works out whether to call or fold against the same range. The source label shows whose question or bet you received. If you use the cloud, **What is sent** shows the hand details before you send them.

## The three open agents

Open **Play Table**. **Players** counts everyone at the table, including you. The default is six. Choose two for heads-up play or up to nine for a full table. The new size takes effect on the next hand. **Agent policy** lets you switch between **R14 Open**, **R15 Open** and **R16 Open**. Hover over an agent name or open **Compare agents** to read how it learns before choosing it. Keep the same policy to carry observations into the next hand. The published agent benchmarks use six players.

Each agent tracks your responses to its bets. The learned model helps choose the size of a post-flop opening bet while you can still respond. The sizing calculation uses a one-opponent estimate, including on a six-seat table. Other decisions use the shared poker policy. Each agent acts using its own cards and public information. They share the local hold’em rules and evaluator. The **Open** names distinguish the competition agents from earlier research engines. No research performance scores are claimed for these agents.

| Agent | What it learns |
| --- | --- |
| R14 Open | How often a player folds, calls or raises at different prices. |
| R15 Open | A small neural network updates its response estimates as it sees actions. |
| R16 Open | How reliable a read is at a given price. A run of calls is evidence against expecting raises. |

After a hand with a qualifying Open bet, the table shows how much the agent actually bet and what it would have bet with empty memory. Both amounts can be the same. For a repeatable check of its prediction, run `pnpm exec tsx scripts/agent-check.ts`. R16 Open’s estimated raise chance on a bet of 25 into 20 fell from 8.00% to 1.68% after 240 calls at that price.

All three Open agents earned more chips than fixed Solid in two simulations on matched deals. R16 Open gained 8.81 big blinds per 100 hands in the first field and 11.62 in the second. Its observations changed the chosen opening bet in 0 of 260 and 10 of 726 opportunities, respectively. R16 retained its advantage over Solid with observations switched off. These trials did not establish an extra gain from adapting to the opponent. In a third field with a published outside opponent, the interval for each agent’s gain over Solid included zero. At a different table with an external opponent who raises, all three earned more than Solid. R16’s observations changed its bet in 0 of 701 checked decisions there. [All four strategies, uncertainty intervals and replay instructions](docs/AGENT_RESULTS.md)

[Agent implementation](src/game/juryAgents.ts) · [Practice exercise generator](docs/SHOWDOWN_PRACTICE.md) · [River call exercise](docs/RIVER_PRICE.md)

## Run locally

For the prebuilt version, [download Poker Lab](https://github.com/Graphite-M/poker-lab-open/releases/latest/download/Poker-Lab.zip), extract it and follow **PLAY.md**.

To build from source, install Node.js 22.12 or newer and pnpm 10.22. From a fresh clone run:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm preview
```

Open **http://127.0.0.1:4710/**. You can also run `pnpm dev` for development, `pnpm test` for the test suite and `pnpm lint` for static checks. The table, exercises and local rules work without credentials. Gemini Nano needs a supported Chrome profile with the model installed. Cloud coaching requires a configured Firebase deployment. [Gemini routes and setup](docs/COACH.md)

## Privacy and licensing

Study completed hands or play a simulation. Completed hands stay in your browser unless you choose to send one decision summary to the cloud coach. Cards and amounts can identify a hand even when names are omitted.

[How the edition was built](docs/PROVENANCE.md) · [Compare every built file with the live demo](scripts/verify-demo.mjs)

Poker Lab’s application, all three Open agents and the 1,400 original exercises in this edition use Apache 2.0. External components retain their own licenses. Poker Lab began on November 22, 2026. The decision exercises, adaptive table, hybrid coach and open agent variants were developed for #BuildHybridAI. [License](LICENSE) · [Notices](NOTICE)
