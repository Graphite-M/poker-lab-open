import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { fieldAction } from './open-field/opponents.ts';

const [runDir, sourceSHA256] = process.argv.slice(2);
const { playSession, aggregatePolicySessions } = await import(pathToFileURL(join(runDir, 'arena.mts')).href);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const arms = ['fixed-solid', 'r14-open', 'r15-open', 'r16-open'];
const receipt = { sourceSHA256, callbackEnabled: true, fields: {} };

function challengeProviders(spec, otherSeats) {
  const providers = {};
  for (const seat of [0, 2, 3, 4, 5]) {
    const style = seat === 0 ? spec.profile : otherSeats[seat - 2];
    providers[seat] = (session, playerSeat, view, rng, handIndex) => fieldAction(view, rng, style, handIndex);
  }
  return providers;
}

function matchesOriginal(live, old) {
  return old && live.hands === old.hands && live.deckSequenceSha256 === old.deckSequenceSha256 &&
    live.testedSeatBbPer100 === (old.testedSeatBbPer100 ?? old.bbPer100) &&
    live.observedFocalResponses === (old.observedFocalResponses ?? old.observations) &&
    live.focalOffers === (old.focalOffers ?? old.offers) &&
    live.testedDecisions === (old.testedDecisions ?? old.timedDecisions) &&
    isDeepStrictEqual(live.counterfactual, old.counterfactual);
}

for (const name of ['table', 'challenge']) {
  const original = await json(`docs/verification/open-${name}-1.1.0.json`);
  const main = name === 'table';
  const plan = await json(main ? 'docs/verification/open-arena-freeze-1.1.0.json' : 'scripts/open-field/protocol.json');
  const hands = main ? plan.constants.handsPerSession : plan.handsPerSession;
  const rows = [];
  for (const spec of plan.sessions) {
    const session = main ? spec : {
      id: `${spec.profile}-${spec.replicate}`, group: spec.profile, seed: spec.seed,
      replicate: spec.replicate, focalProfile: 'solid',
    };
    const providers = main ? {} : challengeProviders(spec, plan.otherSeatsInOrder);
    for (const arm of arms) {
      const old = original.sessions.find(row => row.seed === spec.seed && row.arm === arm);
      const live = playSession(session, arm, hands, providers);
      if (!matchesOriginal(live, old)) throw new Error(`Release differs from the registered result in ${name}/${session.id}/${arm}`);
      rows.push(live);
    }
  }
  const policies = Object.fromEntries(arms.map(arm => {
    const result = aggregatePolicySessions(rows, arm);
    return [arm, { meanBbPer100: result.meanBbPer100,
      decisionP50Us: result.medianDecisionLatencyUs, decisionP95Us: result.p95DecisionLatencyUs }];
  }));
  receipt.fields[name] = { matchedSessionArms: rows.length, handsPerArm: hands * plan.sessions.length,
    actualHandExecutions: hands * rows.length, policies };
}
await writeFile(join(runDir, 'result.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
