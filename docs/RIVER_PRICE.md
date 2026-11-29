# River price exercise

After a finished hand, the Gemini follow-up menu can offer a river counterfactual when the saved action is a heads-up decision facing the opponent's first river bet. For a broad legal range, Gemini proposes an integer bet size. The app validates it and builds the actual Call/Fold question locally. Gemini never supplies the answer or expected value.

The question changes only the bet size. It states that the same one-opponent range and displayed chance to win apply at the alternate size, and that a call reaches showdown. The app calculates expected net chips against folding from those facts:

`call value versus folding = share × (pot before the bet + 2 × bet) − bet`

Local facts include the pot before the original bet, displayed chance to win, minimum bet, effective stack, original price, and legal chip increment. The model receives only a broad legal integer interval and the instruction to choose a different price. It does not receive the break-even threshold or the validator's safe price bands. The app rejects non-integers, the original bet, sizes outside both players' effective stacks, and amounts whose correct action could change within the half-point uncertainty from displayed percentage rounding. It also requires at least one chip of value separation from zero.

When the legal range has at least eight safe alternatives and each integer chip amount maps to a legal table price, Gemini can propose the price. Smaller, non-integer-step, missing, or rejected proposals use a stable locally chosen price. Older saved replies without `betChips` still build this local fallback question. A stored valid proposal rebuilds the same question and answer after reload.

Three of the five existing synthetic Nano examples qualify for a generated price: King-eight, Queen-four, and Jack-three. The fixed five-hand sample is unchanged. A separate Q-Q river example in `facts.test.ts` checks counterfactual price validation without changing the Nano sample.

This is a conditional arithmetic lesson, not a claim that a real opponent's range stays fixed when bet size changes. It does not model folds, raises, or future betting. Ties are already included as half a pot share in the local showdown estimate.
