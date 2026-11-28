import { writeFileSync } from 'node:fs';
import { createRng, formatCard, fullDeck, shuffle, type Card, type Rng } from '../src/core/cards';
import { evaluate } from '../src/core/evaluate';
import { classifyMadeHand, type MadeHand } from '../src/core/madeHand';
import { showdownModel, type ShowdownContext } from '../src/trainer/showdownModel';

const SEED = 260_711;
const BOARD_BUDGET = 220;
const HANDS_PER_BOARD = 36;
const BIG_BLIND = 10;
const TOLERANCE = 0.01;
const DECK = fullDeck();
const SIZES = [40, 80, 140] as const;
const CONTEXTS = ['open', 'bet', 'raise'] as const;
const QUOTAS = { open: [117, 117], bet: [117, 116], raise: [117, 116] } as const;

type Street = 'turn' | 'river';
type Seat = 0 | 1;
type Move = 'check' | 'bet' | 'fold' | 'call' | 'allin';
interface Choice { kind: Move; amount: number; value: number }
interface Step { street: Street; seat: Seat; kind: Move; amount: number }
interface Deal { cards: [Card, Card]; made: MadeHand; ranks: Int32Array }
interface ValueTotals {
  count: number;
  points: number;
  calls: number;
  callPoints: number;
  betWeight: number;
  betPoints: number;
  raiseWeight: number;
  raisePoints: number;
}

const roundChips = (value: number): number => Math.round(value * 100) / 100;
const roundedShare = (value: number): number => Math.round(value * 1_000_000) / 1_000_000;

function prepareBoard(board: readonly Card[]): Deal[] {
  const remaining = DECK.filter((card) => !board.includes(card));
  const positions: Deal[] = [];
  for (const [index, a] of remaining.entries()) {
    for (const b of remaining.slice(index + 1)) {
      const cards: [Card, Card] = [a, b];
      const current = [...board, a, b];
      const ranks = new Int32Array(52);
      if (board.length === 5) ranks[0] = evaluate(current);
      else for (const river of remaining) if (river !== a && river !== b) ranks[river] = evaluate([...current, river]);
      positions.push({ cards, made: classifyMadeHand(cards, board), ranks });
    }
  }
  return positions;
}

function compare(hero: Deal, opponent: Deal, board: readonly Card[], rivers: readonly Card[]): number {
  if (board.length === 5) {
    const difference = (hero.ranks[0] ?? 0) - (opponent.ranks[0] ?? 0);
    return difference === 0 ? 0.5 : Number(difference > 0);
  }
  let points = 0;
  let count = 0;
  for (const river of rivers) {
    const target = opponent.ranks[river] ?? 0;
    // River cards held by the opponent are excluded below, independently of rank.
    if (opponent.cards.includes(river)) continue;
    const own = hero.ranks[river] ?? 0;
    points += own === target ? 0.5 : Number(own > target);
    count += 1;
  }
  return points / count;
}

function totals(hero: Deal, board: readonly Card[], positions: readonly Deal[]): ValueTotals {
  const rivers = DECK.filter((card) => !board.includes(card) && !hero.cards.includes(card));
  const out: ValueTotals = { count: 0, points: 0, calls: 0, callPoints: 0, betWeight: 0, betPoints: 0, raiseWeight: 0, raisePoints: 0 };
  for (const opponent of positions) {
    if (opponent.cards.some((card) => hero.cards.includes(card))) continue;
    const value = compare(hero, opponent, board, rivers);
    const made = opponent.made;
    const call = showdownModel.callsOpenBet(made);
    const betWeight = showdownModel.betWeights[made];
    const raiseWeight = showdownModel.raiseWeights[made];
    out.count += 1;
    out.points += value;
    out.calls += Number(call);
    out.callPoints += call ? value : 0;
    out.betWeight += betWeight;
    out.betPoints += betWeight * value;
    out.raiseWeight += raiseWeight;
    out.raisePoints += raiseWeight * value;
  }
  return out;
}

function position(context: ShowdownContext, street: Street, seat: Seat, potBefore: number, stack: number, total: ValueTotals) {
  const opponent: Seat = seat === 0 ? 1 : 0;
  const leadCheck: Step[] = seat === 1 ? [{ street, seat: opponent, kind: 'check', amount: 0 }] : [];
  if (context === 'open') {
    const equity = total.points / total.count;
    const betValue = ((total.count - total.calls) * potBefore + total.callPoints * (potBefore + 2 * stack) - total.calls * stack) / total.count;
    const choices: Choice[] = [
      { kind: 'check', amount: 0, value: roundChips(equity * potBefore) },
      { kind: 'bet', amount: stack, value: roundChips(betValue) },
    ];
    return { pot: potBefore, stack, toCall: 0, history: leadCheck, choices, equity };
  }

  const isRaise = context === 'raise';
  const earlierBet = isRaise ? Math.floor(stack / 2) : 0;
  const opponentCommitment = earlierBet + stack;
  const previous: Step[] = isRaise
    ? [...leadCheck, { street, seat, kind: 'bet', amount: earlierBet }]
    : seat === 0 ? [{ street, seat, kind: 'check', amount: 0 }] : [];
  const history: Step[] = [...previous, { street, seat: opponent, kind: 'allin', amount: opponentCommitment }];
  const pot = potBefore + earlierBet + opponentCommitment;
  const equity = isRaise ? total.raisePoints / total.raiseWeight : total.betPoints / total.betWeight;
  const choices: Choice[] = [
    { kind: 'fold', amount: 0, value: 0 },
    { kind: 'call', amount: stack, value: roundChips(equity * (pot + stack) - stack) },
  ];
  return { pot, stack, toCall: stack, history, choices, equity };
}

function generateStreet(street: Street, rng: Rng) {
  const size = street === 'turn' ? 4 : 5;
  const counts = Object.fromEntries(CONTEXTS.map((context) => [context, [0, 0]])) as Record<ShowdownContext, [number, number]>;
  const boardKeys = new Set<string>();
  const complete = () => CONTEXTS.every((context) => counts[context].every((count, index) => count === QUOTAS[context][index]));
  const questions = [];
  for (let boardNo = 0; boardNo < BOARD_BUDGET && !complete(); boardNo += 1) {
    const board = shuffle([...DECK], rng).slice(0, size);
    const boardKey = [...board].sort((a, b) => a - b).join(',');
    if (boardKeys.has(boardKey)) continue;
    boardKeys.add(boardKey);
    const deals = prepareBoard(board);
    const heroIndices = shuffle(deals.map((_, index) => index), rng).slice(0, HANDS_PER_BOARD);
    for (const [handNo, index] of heroIndices.entries()) {
      const hero = deals[index];
      if (hero === undefined) throw new Error('Missing dealt hand');
      const scores = totals(hero, board, deals);
      for (const [c, context] of CONTEXTS.entries()) {
        const seat: Seat = (boardNo + handNo + c) % 2 === 0 ? 0 : 1;
        const stakes = SIZES[(boardNo + 2 * handNo + c) % SIZES.length] ?? 80;
        const potBefore = [100, 150, 220][(boardNo + handNo + c) % 3] ?? 150;
        const spot = position(context, street, seat, potBefore, stakes, scores);
        const [first, second] = spot.choices;
        if (!first || !second) throw new Error('Missing action value');
        const gap = second.value - first.value;
        const best = gap > 0 ? 1 : 0;
        if (counts[context][best] >= QUOTAS[context][best] || Math.abs(gap) < spot.pot * 0.02) continue;
        counts[context][best] += 1;
        questions.push({
          id: ['sd', street, context, boardNo, handNo].join('-'),
          scenario: 'single-raised',
          flopLine: boardNo % 2 === 0 ? 'check-check' : 'check-bet-call',
          seat, street, board: board.map(formatCard), hand: hero.cards.map(formatCard),
          ...spot, equity: roundedShare(spot.equity),
        });
      }
      if (complete()) break;
    }
  }
  if (!complete()) throw new Error('Could not fill practice quotas: ' + JSON.stringify({ street, counts }));
  return questions;
}

const rng = createRng(SEED);
const questions = [...generateStreet('turn', rng), ...generateStreet('river', rng)];
if (questions.length !== 1400) throw new Error('Expected 1,400 questions');
writeFileSync(process.argv[2] ?? 'public/showdown-drills.json', JSON.stringify({ version: 1, bigBlind: BIG_BLIND, tolerance: TOLERANCE, questions }) + '\n');
console.log('Wrote', questions.length, 'practice spots from synthetic cards and deterministic models');
