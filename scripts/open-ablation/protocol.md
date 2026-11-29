# Open memory ablation 1.1.0

## Question and scope

Estimate how much of each Open agent's measured result changes when it is allowed to use public responses observed earlier in the same session, compared with its own unchanged prior. This is a follow-up analysis registered after the original arena and independent field results were recorded. It does not change or replace either primary result.

The only decision-behavior change in the replay runner is that the call which stores an eligible focal player's public response in Open-agent memory is replaced by a no-op. R14, R15 and R16 still use their complete production decision functions and their normal fresh memory initialization. R15 keeps its deterministic initialized network, but receives no updates. The Solid policy, action and card RNG streams, focal seat, opponents, gate, equity calculations, bets, hand engine and settlement are unchanged. Memory is re-created by the same production function at every session boundary.

## Frozen inputs

Replay the exact 40-session, 300-hand-per-session main arena seed plan from `docs/verification/open-arena-freeze-1.1.0.json` and the exact 32-session, 600-hand-per-session independent field seed plan from `scripts/open-field/protocol.json`. Each Open policy and fixed Solid plays every session. Replayed ordered-deck digests must match the corresponding public per-session result for every session and arm in `docs/verification/open-table-1.1.0.json` and `docs/verification/open-challenge-1.1.0.json`. The field keeps all five explicitly supplied field opponents and their original hand-index schedule.

The source is the tagged 1.0.1 policy `5807d3dc435917b8eab30f532e5a0f0fbb239775`; the exact copy and base runner hashes are checked against the original frozen plan before generating the ablation runner. The generator requires exactly one match for the memory-write call and one for its self-check expectation. The generated runner hashes itself and the field runner, protocol, opponent family, common engine and policy sources before freezing. No model or parameter is fitted on either set.

## Measure and analysis

For each session and policy, calculate paired `learned-enabled bb/100 - fixed-prior bb/100`, where `learned-enabled` is the original saved result and `fixed-prior` is the no-observation replay. Report main arena and independent field separately. The session is the independent unit because agent memory would persist across hands. For each field, calculate a two-sided 95% familywise interval over R14, R15 and R16 using 10,000 paired, stratified session-bootstrap replicates and a max-absolute-t correction. Resample within the already fixed profile groups (10 sessions per group in the arena; 8 in the field), preserving each session pair. Bootstrap seeds are `0x41424c31` for the arena and `0x41424c32` for the field.

No sessions, profiles, hands, metrics, policies, bootstrap settings or intervals are dropped, changed, tuned or selected after observing the ablation results. Report positive, negative and unresolved estimates as measured. This is synthetic simulation evidence, not a human pilot and not an estimate of performance against real opponents.

## Integrity checks

Before using an ablation result, require the frozen seed/session lists to match their primary plans exactly; all three Open arms and Solid to complete every planned hand; every Open memory to remain empty; and each session/arm ordered-deck digest to match its original result. The base runner's live hand checks continue to reject illegal actions and non-zero-sum settlement. A result with any mismatch is invalid and is not scored.
