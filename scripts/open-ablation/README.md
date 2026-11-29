# Open-agent memory ablation

This replay asks whether the observed session results change when R14, R15 or R16 cannot store a player's public responses. Each agent keeps its own initial prior and the full production decision rule. The only decision change is the disabled memory write. The experiment uses the already published 40-session table arena and 32-session independent field; it does not fit or tune an agent.

## Replay from a clean clone

Install the repository dependencies with `pnpm install --frozen-lockfile`, then run these commands from the repository root:

```sh
pnpm exec tsx scripts/open-ablation/generate.ts
OPEN_ARENA_OUT=reports/open-memory-ablation-replay/arena pnpm exec tsx reports/open-memory-ablation-1.1.0-v2/runner.ts freeze
OPEN_ARENA_OUT=reports/open-memory-ablation-replay/arena pnpm exec tsx scripts/open-ablation/verify-plan.ts
OPEN_ARENA_OUT=reports/open-memory-ablation-replay/arena pnpm exec tsx reports/open-memory-ablation-1.1.0-v2/runner.ts run
pnpm exec tsx reports/open-memory-ablation-1.1.0-v2/field-runner.ts reports/open-memory-ablation-replay/field
pnpm exec tsx scripts/open-ablation/analyze.ts reports/open-memory-ablation-replay/arena/results.json reports/open-memory-ablation-replay/field/results.json reports/open-memory-ablation-replay/arena/freeze.json reports/open-memory-ablation-replay/analysis.json
```

Generated runner copies and replay results stay under the ignored `reports/` directory. The generator checks the public frozen main plan, both public per-session result files, the original frozen source hashes, and the independent field seed plan. The verifier requires exact seed-list agreement before the replay. The analyzer checks every session/arm deck digest and the unchanged Solid control before calculating paired deltas.

## Reading the report

The checked-in result is [open-memory-1.1.0.json](../../docs/verification/open-memory-1.1.0.json). It reports `learning-enabled minus own fixed prior` in big blinds per 100 hands, separately for the table arena and independent field. It counts sessions with a non-zero outcome delta and reports a familywise 95% paired session-bootstrap interval for the three agents in each field.

An all-zero sample interval `[0, 0]` means the paired outcomes were identical on every tested session. It does not establish general equivalence. If zero-standard-error bootstrap samples fall away from the observed center, the report flags that interval as unstable. The simulations use synthetic opponents and do not establish improvement against human players.
