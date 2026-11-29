# River price exercise

After a finished hand, the Gemini follow-up menu can offer a river counterfactual when the saved action is a heads-up decision facing the opponent's first river bet. It asks whether calling or folding would earn more against the range Poker Lab already estimated for that bet.

The question changes only the bet size. It states that the same one-opponent range and the same displayed showdown share apply at the alternate size, and that a call reaches showdown. The answer is computed locally from those facts:

`call value versus folding = share × (pot before the bet + 2 × bet) − bet`

The app offers the exercise only when it has a river betting range, the hero has not put chips in on the river, neither player is all-in, the theoretical break-even price falls between the minimum bet and both players' effective stacks, and the tested alternate size is a legal whole-chip bet far enough from break-even to survive the displayed percentage rounding. The threshold is mathematical and can fall between chip increments; the alternate price is a legal table size. Multiway pots and raises are skipped. Options are the locally calculated `Call` and `Fold`, in a stable order per hand; Gemini only selects among the existing follow-up questions.

This is a conditional arithmetic lesson, not a claim that an opponent's real range stays fixed when bet size changes. It does not model folds, raises, or future betting. Three of the five existing synthetic Nano examples qualify: King-eight, Queen-four, and Jack-three. The separate Q-Q river example in `facts.test.ts` checks the same calculation without changing the five-hand Nano sample.
