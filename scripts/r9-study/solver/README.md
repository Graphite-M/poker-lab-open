# Reproduce the frozen river LP

This study rebuilds 256 river games, each with 12 possible hands per player. It solves each game with SciPy/HiGHS and plays both policies on the same 16 draws per board.

In a 100-chip pot, average loss relative to the best move was **7.05 chips** without the safeguard and **2.48 chips** with it. The paired reduction was **4.57 chips**, with a 95% interval of **3.23 to 5.90 chips** across 32 seed blocks. The original costs were 7.07 and 2.49 chips. On three boards the new solver found an equally good response strategy that gives a different value to a shove the opener never makes in equilibrium. The replay keeps those differences. [Solver results](result.json)

## Run it

Requirements: Node.js 22.12 or later, pnpm, `uv`, Python 3.12, and SciPy 1.18.1. The app’s seven-card evaluator scores showdowns; SciPy is used only by this optional research script.

```sh
pnpm install --frozen-lockfile
pnpm exec tsx scripts/r9-study/solver/prepare.mts --out=outputs/r9-river-solver/games.jsonl
pnpm exec tsx scripts/r9-replay/decision-replay.ts --board-counts=outputs/r9-river-solver/action-counts.json
uv run --python 3.12 --with scipy==1.18.1 python scripts/r9-study/solver/solve.py \
  --input=outputs/r9-river-solver/games.jsonl \
  --output=outputs/r9-river-solver/solutions.jsonl \
  --meta=outputs/r9-river-solver/solver-metadata.json
pnpm exec tsx scripts/r9-study/solver/evaluate.mts \
  --games=outputs/r9-river-solver/games.jsonl \
  --solutions=outputs/r9-river-solver/solutions.jsonl \
  --action-counts=outputs/r9-river-solver/action-counts.json \
  --paired-costs=scripts/r9-study/fixtures/river-paired-costs-v1.jsonl \
  --out-dir=outputs/r9-river-solver/evaluation
```

To run without network access, use `uv run --offline` when SciPy 1.18.1 is already in the local `uv` cache. None of these steps adds SciPy to `package.json`, changes the app, or sends data to a service.

## Frozen game and range recipe

`prepare.mts` verifies the checked-in case fixture against its manifest, including its SHA-256. For each block it uses the recorded Mulberry32 seed to shuffle the standard deck, takes five cards for the river board and the next two for the dealt opener hand, then samples 12 opponent hand types from the undealt deck. It independently generates 11 alternative opener hands from the board-only deck with seed `(seed * 11 + 31 * index) mod 2^32`; the dealt hand is opener type zero. Range card lists are never included in the emitted file. It stores hashes and the showdown share matrix only.

Every candidate range type keeps its own two cards. Illegal pairs that share a card are excluded; chance is uniform over all remaining legal pairs. The payoff matrix uses the app’s evaluator: a win is `1`, a tie is `0.5`, a loss is `0`.

## LP and reported values

The opener can check or shove 100 chips into a 100-chip pot. After a shove, each responder hand can fold or call. Each of the 12 opener and responder hand types may use its own mixed action. The LP maximizes the opener’s value while the responder chooses the cheaper response for each hand type.

Values are reported in units of a 100-chip pot. For showdown share `s`, the check value is `s`, fold value after a shove is `1`, and call value is `3s - 1`. The dealt hero’s check EV is the mean showdown share against its 12 legal opponent types. Its shove EV averages the fold/call values using the LP responder mixture.

The solver independently recomputes the opener’s and responder’s best-response bounds for every board. `lpGapPerPot` is the difference between those bounds; `lpGapChips` scales it to chips. Degenerate games can have several valid LP response mixtures. If the dealt hand never shoves in one optimum, its counterfactual shove EV can differ across valid equilibria even when game value and the LP gap agree. The run metadata and per-board results keep that distinction visible.

The evaluation combines the new check and shove values with the 16 replayed choices per board. It calculates each policy’s loss as `max(checkEV, shoveEV) - selectedEV`. The historical per-board costs serve as a comparison after the calculation. The optional `--snapshot=PATH` argument also checks the original recorded actions and values if you have that archive.
