import { createRng } from '../src/core/cards';
import { createOpenAgentMemory, decideOpenAgent, observeOpenAgentAction, predictOpenAgentResponse } from '../src/game/juryAgents';
import { call, check, play, stackedDeck, table } from '../src/game/testSupport';

// Replay one artificial learning signal at a time, then ask the same agent to act on the same deal.
const hand = table([1000, 1000], { deck: stackedDeck(['Ah Kd', '9c 8c'], 'As 7h 2d 3s 4c') });
play(hand, [call, check, check]);
const decision = hand.view();
hand.act({ type: 'bet', to: 25 });
const response = hand.view();
const price = response.toCall / (response.pot - response.toCall);
const rows = [];
for (const version of ['r14', 'r15', 'r16'] as const) {
  for (const history of ['fresh', 'calls', 'raises'] as const) {
    const memory = createOpenAgentMemory(version);
    for (let i = 0; i < (history === 'fresh' ? 0 : 240); i++) {
      const action = history === 'calls' ? { type: 'call' as const } : { type: 'raise' as const, to: 60 };
      observeOpenAgentAction(memory, response, action, { priceToPot: price, raiseAvailable: response.legal.canRaise });
    }
    const prediction = predictOpenAgentResponse(memory, price, response.street);
    rows.push({ version, history, observations: memory.observations.length, priceToPot: price,
      predictedRaise: prediction.raise, action: decideOpenAgent(version, decision, createRng(18), memory) });
  }
}
process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
