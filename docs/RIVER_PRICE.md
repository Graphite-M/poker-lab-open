# River price exercise

After a finished hand, the Gemini follow-up menu can offer a river counterfactual when the saved action is a heads-up decision facing the opponent's first river bet. For a broad legal range, Gemini proposes an integer bet size. The app validates it and builds the actual Call/Fold question locally. Gemini never supplies the answer or expected value.

The question changes only the bet size. It states that the same one-opponent range and displayed chance to win apply at the alternate size, and that a call reaches showdown. The app calculates expected net chips against folding from those facts:

`call value versus folding = share × (pot before the bet + 2 × bet) − bet`

The app gives Gemini the hand context and the allowed ranges of whole-chip bets. For example, the fictional King-eight hand allows 10–32, 40–219, or 221–860 chips. The prompt leaves out which ranges favor calling and the break-even price. The app excludes the recorded bet, respects both players’ remaining chips, and requires the call to gain or lose at least one chip even if the displayed win percentage was rounded up or down by half a point. You can inspect the hand-specific details under **What is sent** before using the cloud.

Gemini can propose a price when at least eight alternatives are safe, a one-chip step is legal, and both calling and folding are valid answers at different prices. If a reply omits the required price or proposes an unsafe amount, the app rejects it. The rule-book coach can still give a local exercise. A saved model reply is checked against the current hand and prompt before reuse. When a saved price passes, reopening the hand shows the same question and answer.

Three of the five existing synthetic Nano examples qualify for a generated price: King-eight, Queen-four, and Jack-three. The fixed five-hand sample is unchanged. A separate Q-Q river example in `facts.test.ts` checks counterfactual price validation without changing the Nano sample.

This is a conditional arithmetic lesson, not a claim that a real opponent's range stays fixed when bet size changes. It does not model folds, raises, or future betting. Ties are already included as half a pot share in the local showdown estimate.
