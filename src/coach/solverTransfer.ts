import { formatCard } from '../core/cards';
import type { DecisionFact } from './facts';
import type { SolverLibrary, SolverQuestion } from '../trainer/solver';

const BETS = new Set(['bet', 'raise', 'allin']);
const SUIT_CODE: Readonly<Record<string, string>> = { '♠': 's', '♥': 'h', '♦': 'd', '♣': 'c' };

function sourceFlopKey(board: string): string | null {
  const cards = board.split(/\s+/).slice(0, 3).map((symbol) => {
    const match = /^(10|[2-9TJQKA])([♠♥♦♣])$/.exec(symbol);
    if (match === null) return null;
    const rank = match[1] === '10' ? 'T' : match[1];
    const suit = SUIT_CODE[match[2] ?? ''];
    return suit === undefined ? null : `${rank ?? ''}${suit}`;
  });
  const valid = cards.filter((card): card is string => card !== null);
  if (valid.length !== 3) return null;
  return valid.sort().join(' ');
}

function facedBet(question: SolverQuestion): boolean {
  return question.toCall > 0 && question.history.some((step) => step.street === question.street && BETS.has(step.kind));
}

function sourceBoardHash(fact: DecisionFact): number {
  const seed = `${fact.street}|${fact.toCallChips > 0}|${fact.board}`;
  let hash = 2166136261;
  for (const character of seed) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return hash >>> 0;
}

/** Selects a stable, independent solver spot that matches the lesson's street and betting context. */
export function pickSolverTransferQuestion(library: SolverLibrary, focus: DecisionFact, excludeQuestionId?: string): SolverQuestion | null {
  if (focus.street !== 'turn' && focus.street !== 'river') return null;

  const sourceFacedBet = focus.toCallChips > 0;
  const sourceFlop = sourceFlopKey(focus.board);
  if (sourceFlop === null) return null;
  const candidates = library.questions
    .filter((question) => question.id !== excludeQuestionId)
    .filter((question) => question.street === focus.street)
    .filter((question) => facedBet(question) === sourceFacedBet)
    .filter((question) => question.board.length >= 3)
    .filter((question) => question.board.slice(0, 3).map(formatCard).sort().join(' ') !== sourceFlop)
    .sort((a, b) => a.id.localeCompare(b.id));

  if (candidates.length === 0) return null;
  return candidates[sourceBoardHash(focus) % candidates.length] ?? null;
}

export function solverTransferCheckId(questionId: string): string {
  return `solver-spot:${questionId}`;
}
