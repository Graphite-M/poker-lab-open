import { createRng, fullDeck, parseCards, type Card } from '../core/cards';
import { BOTS, decide } from '../game/bots';
import { createR9Agent, type R9Trace } from '../game/r9/agent';
import { Hand, type DecisionView, type LoggedAction, type PlayerAction, type Street } from '../game/engine';

const HERO_SEAT = 0;
const TARGET_SEAT = 1;
const STACK = 1000;
const SMALL_BLIND = 5;
const BIG_BLIND = 10;
const HISTORY_RESPONSE_COUNT = 3;
const OFFER_HANDS = [
  { hero: 'As Ad', board: '2c 7d 9h Js 3s' },
  { hero: 'Ks Kd', board: '2h 6d 8c Td 4s' },
  { hero: 'Qs Qd', board: '3c 7h 9d Jc 4d' },
  { hero: 'Ah Ac', board: '2d 7c 9s Jd 3h' },
  { hero: 'Kh Kc', board: '2s 6c 8d Ts 4h' },
  { hero: 'Qh Qc', board: '3d 7s 9c Jh 4c' },
  { hero: 'As Ah', board: '2h 6s 8c Td 4d' },
  { hero: 'Ks Kh', board: '3s 7c 9d Jc 4h' },
] as const;

export type SyntheticResponse = 'fold' | 'call';

export interface PublicR9Offer {
  handIndex: number;
  potBeforeBet: number;
  riverBet: number;
  response: SyntheticResponse;
}

export interface SyntheticOfferInput {
  handIndex: number;
  heroCards: readonly Card[];
  board: readonly Card[];
  pot: number;
  baseAction: PlayerAction;
  randomValue: number;
}

export interface R9StyleCase {
  id: 'fold-heavy' | 'call-heavy';
  label: string;
  response: SyntheticResponse;
  offers: PublicR9Offer[];
  offerInputs: SyntheticOfferInput[];
  action: PlayerAction;
  trace: R9Trace | null;
}

export interface R9Comparison {
  view: DecisionView;
  baseAction: PlayerAction;
  foldHeavy: R9StyleCase;
  callHeavy: R9StyleCase;
  randomValue: number;
}

function deckFor(heroText: string, boardText: string): Card[] {
  const hero = parseCards(heroText);
  const board = parseCards(boardText);
  const unavailable = new Set([...hero, ...board]);
  const rest = fullDeck().filter((card) => !unavailable.has(card));
  const targetHole = rest.slice(0, 2);
  return [...hero, ...targetHole, ...board, ...rest.slice(2)];
}

function newHand(hero: string, board: string, seed: number): Hand {
  return new Hand({
    seats: [
      { name: 'You', stack: STACK },
      { name: 'Synthetic opponent', stack: STACK },
    ],
    button: HERO_SEAT,
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    rng: createRng(seed),
    deck: deckFor(hero, board),
  });
}

function expectTurn(hand: Hand, street: Street, seat: number, message: string): void {
  const currentStreet: Street = hand.street;
  const currentSeat: number | null = hand.toAct;
  if (currentStreet !== street || currentSeat !== seat) throw new Error(message);
}

function playToRiver(hand: Hand): void {
  expectTurn(hand, 'preflop', HERO_SEAT, 'The synthetic hand did not start at the expected seat');
  hand.act({ type: 'call' });
  expectTurn(hand, 'preflop', TARGET_SEAT, 'The target was not next preflop');
  hand.act({ type: 'check' });

  for (const street of ['flop', 'turn'] as const) {
    expectTurn(hand, street, TARGET_SEAT, `Unexpected ${street} action order`);
    hand.act({ type: 'check' });
    expectTurn(hand, street, HERO_SEAT, `The hero was not next on the ${street}`);
    hand.act({ type: 'check' });
  }

  expectTurn(hand, 'river', TARGET_SEAT, 'The synthetic hand did not reach a river check');
  hand.act({ type: 'check' });
  expectTurn(hand, 'river', HERO_SEAT, 'The hero was not next on the river');
}

function makeBaseAndRandom(view: DecisionView, seed: number): { base: PlayerAction; random: number } {
  const randomSource = createRng(seed);
  const base = decide(BOTS.solid, view, randomSource);
  return { base, random: randomSource() };
}

function isBet(action: PlayerAction): action is PlayerAction & { to: number } {
  return (action.type === 'bet' || action.type === 'raise') && action.to !== undefined;
}

function publicOffer(actions: readonly LoggedAction[], handIndex: number): PublicR9Offer | null {
  const betIndex = actions.findIndex((action) =>
    action.street === 'river' && action.seat === HERO_SEAT && (action.type === 'bet' || action.type === 'raise'),
  );
  const bet = actions[betIndex];
  const response = actions[betIndex + 1];
  if (bet === undefined || response === undefined || response.seat !== TARGET_SEAT ||
      response.street !== 'river' || (response.type !== 'fold' && response.type !== 'call')) return null;
  return {
    handIndex,
    potBeforeBet: actions.slice(0, betIndex).reduce((total, action) => total + action.amount, 0),
    riverBet: bet.to,
    response: response.type,
  };
}

function legalInView(view: DecisionView, action: PlayerAction): boolean {
  if (action.type === 'fold') return true;
  if (action.type === 'check') return view.legal.canCheck;
  if (action.type === 'call') return view.legal.callAmount > 0;
  if (action.to === undefined || !view.legal.canRaise) return false;
  return Number.isInteger(action.to) && action.to >= view.legal.minRaiseTo && action.to <= view.legal.maxRaiseTo;
}

function buildCase(response: SyntheticResponse, label: string): {
  agent: ReturnType<typeof createR9Agent>;
  offers: PublicR9Offer[];
  offerInputs: SyntheticOfferInput[];
} {
  const agent = createR9Agent();
  const offers: PublicR9Offer[] = [];
  const offerInputs: SyntheticOfferInput[] = [];
  let handIndex = 0;

  for (const deal of OFFER_HANDS) {
    if (offers.length >= HISTORY_RESPONSE_COUNT) break;
    const hand = newHand(deal.hero, deal.board, 0x523900 + handIndex);
    playToRiver(hand);
    const view = hand.view();
    const { base, random } = makeBaseAndRandom(view, 0x523910 + handIndex);
    const action = agent.choose(view, TARGET_SEAT, TARGET_SEAT, base, random);
    if (!legalInView(view, action)) throw new Error('LEM Poker Lite R9 returned an illegal action in the synthetic history');
    hand.act(action);

    if (isBet(action) && hand.toAct === TARGET_SEAT) {
      hand.act({ type: response });
    }
    agent.finish(hand.log, handIndex, HERO_SEAT, TARGET_SEAT, 2);
    const event = publicOffer(hand.log, handIndex);
    if (event !== null) {
      offers.push(event);
      offerInputs.push({
        handIndex,
        heroCards: [...view.hole],
        board: [...view.board],
        pot: view.pot,
        baseAction: base.to === undefined ? { type: base.type } : { type: base.type, to: base.to },
        randomValue: random,
      });
    }
    handIndex += 1;
  }

  if (offers.length < HISTORY_RESPONSE_COUNT) throw new Error(`Could not create ${String(HISTORY_RESPONSE_COUNT)} legal ${label.toLowerCase()} offers`);
  return { agent, offers, offerInputs };
}

function candidateDecision(hero: string, board: string, potSeed: number): {
  hand: Hand;
  view: DecisionView;
  base: PlayerAction;
  random: number;
} {
  const hand = newHand(hero, board, potSeed);
  playToRiver(hand);
  const view = hand.view();
  const { base, random } = makeBaseAndRandom(view, 0x523980);
  return { hand, view, base, random };
}

/** Creates two independent R9 memories from legal synthetic public logs, then decides on one shared river spot. */
export function buildR9Comparison(): R9Comparison {
  const fold = buildCase('fold', 'Fold-heavy');
  const call = buildCase('call', 'Call-heavy');
  if (fold.offerInputs.length !== call.offerInputs.length || fold.offerInputs.some((input, index) =>
    JSON.stringify(input) !== JSON.stringify(call.offerInputs[index]))) {
    throw new Error('The two histories must share every offer hand, pot, base, and random value');
  }
  if (fold.offers.length !== call.offers.length || fold.offers.some((offer, index) => {
    const counterpart = call.offers[index];
    return counterpart === undefined || offer.handIndex !== counterpart.handIndex ||
      offer.potBeforeBet !== counterpart.potBeforeBet || offer.riverBet !== counterpart.riverBet;
  })) {
    throw new Error('The two histories must share every offered hand, pot, and bet size');
  }
  const candidate = candidateDecision('7c 6c', 'As Kd 9h 7s 2c', 0x523970);
  const { view, base, random } = candidate;
  const targetSeat = TARGET_SEAT;
  if (candidate.hand.toAct !== HERO_SEAT || view.seat !== HERO_SEAT) throw new Error('The shared decision is not at the expected seat');
  const nextSeat = TARGET_SEAT;
  const foldAction = fold.agent.choose(view, targetSeat, nextSeat, base, random);
  const callAction = call.agent.choose(view, targetSeat, nextSeat, base, random);
  if (!legalInView(view, foldAction) || !legalInView(view, callAction)) {
    throw new Error('LEM Poker Lite R9 returned an illegal action in the shared decision spot');
  }
  return {
    view,
    baseAction: base,
    foldHeavy: { id: 'fold-heavy', label: 'Fold-heavy', response: 'fold', offers: fold.offers, offerInputs: fold.offerInputs, action: foldAction, trace: fold.agent.trace() },
    callHeavy: { id: 'call-heavy', label: 'Call-heavy', response: 'call', offers: call.offers, offerInputs: call.offerInputs, action: callAction, trace: call.agent.trace() },
    randomValue: random,
  };
}

export function formatR9Action(action: PlayerAction): string {
  if (action.type === 'bet' || action.type === 'raise') return `${action.type === 'bet' ? 'Bet' : 'Raise'} to ${String(action.to ?? 0)} chips`;
  return action.type === 'check' ? 'Check' : action.type === 'call' ? 'Call' : 'Fold';
}

export function formatStreet(street: Street): string {
  return street.charAt(0).toUpperCase() + street.slice(1);
}
