# Original Turn & River Coach exercises

The 1,400 heads-up positions cover both seats and six situations. The two streets each cover a final bet, a bet all-in and a raise all-in. The app shows the opponent assumptions before the answer and compares the expected net chips for each option afterwards. One-percent pot tolerance grades choices, with a two-percent minimum gap in the shipped questions.

## The model

The generator deals from a full 52-card deck using seed 260711. It uses Poker Lab's own evaluator and grades an exercise by enumerating legal opponent combinations. For the turn it also enumerates each remaining legal river. A split pot counts as half. Cards held by the player or already on the board are removed. The distributions are practice assumptions defined by the project.

| Situation | Assumed opponent policy | Offered choices |
|---|---|---|
| Opening the last action | Legal combinations have equal weight. The opponent calls with top pair or a stronger made hand. Any uncalled bet wins the current pot. A check or call settles at showdown after any remaining card. | Check, Bet |
| Facing a bet all-in | Legal combinations receive weights 6, 4, 2, 3, 1 for strong hand, top pair, weak pair, draw and unmade hand. | Fold, Call |
| Facing a raise all-in | The same groups have weights 12, 6, 2, 3, 1. Previous bets are already in the pot. | Fold, Call |

For a call of C into a pot P that already includes the last opponent bet, the net value is the showdown share times (P + C), minus C. Folding is worth zero additional chips. For an opening bet B into P, the player wins P when the opponent folds. If called, the showdown share is multiplied by (P + 2B), then B is subtracted. Checking is worth the showdown share times P. The exercise stops betting at the current decision. The figures describe this model and the actions the exercise offers.

Each street contains 700 exercises. The generator keeps roughly equal counts for the two preferred actions within each of the six situations. These quotas are a teaching choice.

## Reproduce

Run **pnpm showdown-drills** to regenerate **public/showdown-drills.json**. Run **pnpm schema-cases** to regenerate the derived regression fixtures, then **pnpm test**. Both are built from this repository's source and synthetic inputs. [Generator](../scripts/generate-showdown-drills.ts) · [Opponent model](../src/trainer/showdownModel.ts) · [License](../LICENSE)
