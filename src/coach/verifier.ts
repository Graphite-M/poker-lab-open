import { RANK_PLURALS, RANK_WORDS, SUIT_SYMBOLS_TEXT, SUIT_WORDS } from '../text/en';

/**
 * Checks model-written study plans against the facts they were given.
 *
 * Every number and every card in the text must appear in the facts, ranks may only be ranks the
 * facts mention, "should have folded"-style claims must name an action the plan actually took, and
 * poker jargon is not allowed. A reply that fails any check is never shown: the caller replaces it
 * with the offline coach's explanation, which is written from the same facts.
 *
 * Two relevance checks sit on top: a hand's take must give the lesson of its selected review focus
 * (it names the plan's action there), and every study-plan step must name a Practice drill.
 *
 * On top: chips and percentages are typed (a percentage must be a percentage of the facts, chips must
 * be chips of the facts), claims about the player's own actions must match what the player did, a loss
 * must be a loss the facts give and never the whole hand's result blamed on one decision, a reason for
 * the plan may only use the numbers of the rounds it is about, a percentage named with a round must belong
 * to that round, what the player did is never given a reason of its own ("you called because…"), internal
 * labels are rejected, and the coach's take is held to a few short sentences.
 *
 * Hand coaching no longer displays model-written prose. Its model selects a bounded question focus,
 * which is checked in `replyChecks.ts` and rendered by the app.
 */

export type ProblemKind =
  | 'number'
  | 'card'
  | 'rank'
  | 'action'
  | 'jargon'
  | 'shape'
  | 'offTopic'
  | 'noDrill'
  | 'played'
  | 'blame'
  | 'reason'
  | 'label'
  | 'restate'
  | 'length'
  | 'literal'
  | 'advice'
  | 'betPrice'
  | 'practice'
  | 'count'
  | 'question';

export interface VerificationProblem {
  kind: ProblemKind;
  /** The exact piece of model text that failed. */
  found: string;
}

export interface VerificationResult {
  passed: boolean;
  problems: VerificationProblem[];
}

export interface AllowedFacts {
  /** Numbers as written in the facts, normalised ("1,200" and "1200" are the same). */
  numbers: ReadonlySet<number>;
  /** Cards as rank-suit keys, "12-0" for the ace of spades. */
  cards: ReadonlySet<string>;
  /** Rank indexes from 0 (two) to 12 (ace). */
  ranks: ReadonlySet<number>;
  /** Action verbs the plan used where the player's decision differed: the only ones "should have…" may name. */
  planActions: ReadonlySet<string>;
  /** Action verbs the plan used anywhere in the hand: "the plan said to fold" is true of any decision that matched it too. */
  statedActions: ReadonlySet<string>;
  /** Numbers the facts write as a percentage ("28%"): a percentage in a reply must be one of these. */
  percents: ReadonlySet<number>;
  /** Numbers the facts write as chips ("40 chips"): a chip amount in a reply must be one of these. */
  chips: ReadonlySet<number>;
}

const RANK_TOKENS: readonly string[] = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

function rankFromToken(token: string): number {
  const upper = token.toUpperCase();
  if (upper === 'T') return 8;
  return RANK_TOKENS.indexOf(upper);
}

function rankFromWord(word: string): number {
  const lower = word.toLowerCase();
  if (lower === 'deuce' || lower === 'deuces') return 0;
  const single = RANK_WORDS.indexOf(lower);
  return single >= 0 ? single : RANK_PLURALS.indexOf(lower);
}

const RANK_WORD_GROUP = [...RANK_WORDS, 'deuce'].join('|');
const SUIT_SYMBOL_GROUP = SUIT_SYMBOLS_TEXT.join('');

/** "K♠", "10 ♥", "Q♦" */
const SYMBOL_CARD = new RegExp(`(10|[2-9TJQKA])\\s?([${SUIT_SYMBOL_GROUP}])`, 'giu');
/** "king of spades", "ten of hearts" */
const WORD_CARD = new RegExp(`\\b(${RANK_WORD_GROUP})s?\\s+of\\s+(${SUIT_WORDS.join('|')})\\b`, 'gi');
/** "Kd", "9h", "Tc": rank letter and a red or club suit letter. Spades and aces are left out on purpose: "7s" reads as sevens and "Ah" as a word. */
const LETTER_CARD = /\b(10|[2-9TJQK])([hdc])\b/g;
/** Ranks named without a suit: "aces", "king", "sevens", "7s", "10s". Singular number words are counts ("two pair"), so only plurals count for them. */
const RANK_MENTION = new RegExp(
  `\\b(aces?|kings?|queens?|jacks?|deuces|${RANK_PLURALS.filter((plural) => !['aces', 'kings', 'queens', 'jacks'].includes(plural)).join('|')})\\b|\\b(10|[2-9])s\\b`,
  'gi',
);
const NUMBER = /\d+(?:,\d{3})*(?:\.\d+)?/g;
/** "should have folded", "the plan was to call"; a rule quoted with its limit ("the plan says to call only bets up to…") is not a claim about this hand. */
const ACTION_CLAIM =
  /\b(?:should have|should've|better to|plan (?:was|is|says|said) to|best play (?:was|is) to)\s+(fold(?:ed)?|call(?:ed)?|check(?:ed)?|bet|raise[d]?|re-?raise[d]?)\b(?![^.!?;]{0,40}?\b(?:only|up to)\b)/gi;

/** Terms an amateur would not know, and the word "bot" for the agents. */
const JARGON =
  /\b(BB|bb\/100|VPIP|PFR|GTO|EV|equity|c-?bet(?:s|ting)?|3-?bet(?:s|ting)?|4-?bet(?:s|ting)?|villain|donk(?:ing)?|nit|fish|bots?)\b/gi;

const cardKey = (rank: number, suit: number): string => `${String(rank)}-${String(suit)}`;

const parseNumber = (text: string): number => Number(text.replaceAll(',', ''));

function actionWord(claim: string): string {
  const lower = claim.toLowerCase().replace('-', '');
  if (lower.startsWith('fold')) return 'fold';
  if (lower.startsWith('call')) return 'call';
  if (lower.startsWith('check')) return 'check';
  if (lower.startsWith('bet')) return 'bet';
  return 'raise';
}

interface CardMatch {
  rank: number;
  suit: number;
  text: string;
}

function findCards(text: string): CardMatch[] {
  const found: CardMatch[] = [];
  for (const match of text.matchAll(SYMBOL_CARD)) {
    found.push({
      rank: rankFromToken(match[1] ?? ''),
      suit: SUIT_SYMBOLS_TEXT.indexOf(match[2] ?? ''),
      text: match[0],
    });
  }
  for (const match of text.matchAll(WORD_CARD)) {
    found.push({
      rank: rankFromWord(match[1] ?? ''),
      suit: SUIT_WORDS.indexOf((match[2] ?? '').toLowerCase()),
      text: match[0],
    });
  }
  for (const match of text.matchAll(LETTER_CARD)) {
    found.push({ rank: rankFromToken(match[1] ?? ''), suit: 'shdc'.indexOf(match[2] ?? ''), text: match[0] });
  }
  return found;
}

function findRanks(text: string): { rank: number; text: string }[] {
  const found: { rank: number; text: string }[] = [];
  for (const match of text.matchAll(RANK_MENTION)) {
    const word = match[1];
    const digits = match[2];
    const rank = word !== undefined ? rankFromWord(word) : rankFromToken(digits ?? '');
    if (rank >= 0) found.push({ rank, text: match[0] });
  }
  return found;
}

/** Removes card mentions so their ranks are not read again as ranks or numbers. */
function withoutCards(text: string): string {
  return text.replace(SYMBOL_CARD, ' ').replace(WORD_CARD, ' ').replace(LETTER_CARD, ' ');
}

const DIGIT_RANK_PLURAL = /\b(10|[2-9])s\b/g;

/** Removes cards and digit rank plurals ("7s"), leaving only the numbers to check. */
function numbersOnly(text: string): string {
  return withoutCards(text).replace(DIGIT_RANK_PLURAL, ' ');
}

/** Builds the allow-list from the exact fact sentences the model was given. */
export function allowedFromFacts(lines: readonly string[], planActions: readonly string[], statedActions: readonly string[] = planActions): AllowedFacts {
  const text = lines.join('\n');
  const cards = new Set<string>();
  const ranks = new Set<number>();
  for (const card of findCards(text)) {
    if (card.rank < 0 || card.suit < 0) continue;
    cards.add(cardKey(card.rank, card.suit));
    ranks.add(card.rank);
  }
  for (const mention of findRanks(text)) ranks.add(mention.rank);
  // Starting hands in words ("Ace-king, same suit") name their ranks in the singular.
  for (const match of text.matchAll(new RegExp(`\\b(${RANK_WORD_GROUP})-(${RANK_WORD_GROUP})\\b`, 'gi'))) {
    ranks.add(rankFromWord(match[1] ?? ''));
    ranks.add(rankFromWord(match[2] ?? ''));
  }
  const numbers = new Set<number>();
  const percents = new Set<number>();
  const chips = new Set<number>();
  const plain = numbersOnly(text);
  for (const match of plain.matchAll(NUMBER)) {
    const value = parseNumber(match[0]);
    numbers.add(value);
    const unit = unitAfter(plain, (match.index ?? 0) + match[0].length);
    if (unit === 'percent') percents.add(value);
    if (unit === 'chips') chips.add(value);
  }
  return { numbers, cards, ranks, planActions: new Set(planActions), statedActions: new Set([...planActions, ...statedActions]), percents, chips };
}

const PERCENT_AFTER = /^\s*(?:%|percent\b)/i;
const CHIPS_AFTER = /^\s*chips?\b/i;

/** What a number counts: a percentage, chips, or anything else (a count, a step). */
function unitAfter(text: string, end: number): 'percent' | 'chips' | 'other' {
  const rest = text.slice(end, end + 12);
  if (PERCENT_AFTER.test(rest)) return 'percent';
  return CHIPS_AFTER.test(rest) ? 'chips' : 'other';
}

/** Checks every text field of one reply. */
export function verifyText(fields: readonly string[], allowed: AllowedFacts): VerificationResult {
  const problems: VerificationProblem[] = [];
  for (const field of fields) {
    for (const card of findCards(field)) {
      if (card.rank < 0 || card.suit < 0 || !allowed.cards.has(cardKey(card.rank, card.suit))) {
        problems.push({ kind: 'card', found: card.text });
      }
    }
    for (const mention of findRanks(withoutCards(field))) {
      if (!allowed.ranks.has(mention.rank)) problems.push({ kind: 'rank', found: mention.text });
    }
    const plain = numbersOnly(field);
    for (const match of plain.matchAll(NUMBER)) {
      const value = parseNumber(match[0]);
      const unit = unitAfter(plain, (match.index ?? 0) + match[0].length);
      const known = unit === 'percent' ? allowed.percents : unit === 'chips' ? allowed.chips : allowed.numbers;
      if (!known.has(value)) {
        problems.push({ kind: 'number', found: unit === 'percent' ? `${match[0]}%` : unit === 'chips' ? `${match[0]} chips` : match[0] });
      }
    }
    for (const match of field.matchAll(ACTION_CLAIM)) {
      // "The plan said to fold" states what the plan did, at any decision; "should have folded" blames a decision that differed.
      const known = /^(?:plan|best play)/i.test(match[0]) ? allowed.statedActions : allowed.planActions;
      if (!known.has(actionWord(match[1] ?? ''))) problems.push({ kind: 'action', found: match[0] });
    }
    for (const match of field.matchAll(JARGON)) problems.push({ kind: 'jargon', found: match[0] });
  }
  return { passed: problems.length === 0, problems };
}

const ACTION_WORD = /\b(re-?rais(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|fold(?:s|ed|ing)?|call(?:s|ed|ing)?|check(?:s|ed|ing)?|bet(?:s|ting)?)\b/gi;
/** Every study-plan step must send the player to one of the Practice drills by name. */
export function checkSteps(steps: readonly string[], drills: readonly string[]): VerificationProblem[] {
  return steps
    .filter((step) => !drills.some((drill) => step.toLowerCase().includes(drill.toLowerCase())))
    .map((step) => ({ kind: 'noDrill' as const, found: step }));
}

/** The four rounds of a hand, as the facts name them. */
export type Round = 'preflop' | 'flop' | 'turn' | 'river';

/** Action classes the player can be said to have taken: a bet and a raise are the same claim. */
type ActionClass = 'fold' | 'check' | 'call' | 'aggressive';

const classOf = (action: string): ActionClass => {
  const word = actionWord(action);
  return word === 'bet' || word === 'raise' ? 'aggressive' : word === 'fold' ? 'fold' : word === 'check' ? 'check' : 'call';
};

const SENTENCE_END = /[.!?;]+/;
const CLAUSE_BREAK = /,|\band\b|\bbut\b|\bthen\b|\bwhile\b|\bwhereas\b/i;
/** A clause that talks about what could or would happen, or what to do: not a claim about what the player did. */
const HYPOTHETICAL = /\b(?:if|when|whenever|unless|until|would|could|should|might|may|will|can|next time|instead|try|always|never|each time|every time|in future|in the future)\b/i;
const ROUND_WORDS: readonly { round: Round; pattern: RegExp }[] = [
  { round: 'preflop', pattern: /\bbefore the flop\b|\bpre-?flop\b/i },
  { round: 'flop', pattern: /\bon the flop\b|\bflop\b/i },
  { round: 'turn', pattern: /\bturn\b/i },
  { round: 'river', pattern: /\briver\b/i },
];

const BEFORE_OR_AFTER_FLOP = /\b(?:before|after) the flop\b|\bpre-?flop\b/gi;
const AFTER_FLOP = /\bafter the flop\b/i;

/** The rounds a piece of text names; "before the flop" is not also the flop, and "after the flop" names no single round. */
function roundsNamed(text: string): Round[] {
  const withoutPhrases = text.replace(BEFORE_OR_AFTER_FLOP, ' ');
  return ROUND_WORDS.filter(({ round, pattern }) => (round === 'preflop' ? pattern.test(text) : pattern.test(withoutPhrases))).map(
    ({ round }) => round,
  );
}

/** A clause with the rounds it is about: the ones it names, or the ones a bare round phrase before it named ("On the river, you called"). */
interface ScopedClause {
  text: string;
  rounds: Round[];
  afterFlop: boolean;
}

/**
 * Splits text into clauses that keep their round. A clause that only names a round ("On the river")
 * hands it to the clauses after it in the same sentence, so a comma cannot separate an action from its round.
 */
function scopedClauses(text: string, breaker: RegExp): ScopedClause[] {
  const clauses: ScopedClause[] = [];
  for (const sentence of text.split(SENTENCE_END)) {
    let carried: Round[] = [];
    let carriedAfter = false;
    for (const clause of sentence.split(breaker)) {
      const own = roundsNamed(clause);
      const ownAfter = AFTER_FLOP.test(clause);
      const bare = clause.trim() !== '' && !/\byou\b|\bplan\b|\bchart\b/i.test(clause) && !new RegExp(ACTION_WORD.source, 'i').test(clause);
      if ((own.length > 0 || ownAfter) && bare) {
        carried = own;
        carriedAfter = ownAfter;
      }
      clauses.push({
        text: clause,
        rounds: own.length > 0 ? own : carried,
        afterFlop: ownAfter || (own.length === 0 && carriedAfter),
      });
    }
  }
  return clauses;
}

const clausesOf = (text: string): ScopedClause[] => scopedClauses(text, CLAUSE_BREAK);

/** "you raised", "you called", "you just called". */
const PLAYER_CLAIM = /\byou\s+(?:also\s+|then\s+|just\s+|only\s+|still\s+)?(re-?raised|raised|called|folded|checked|bet)\b/gi;
/** "you did not call", "you never raised": a claim that an action was not taken. */
const NEGATED_CLAIM =
  /\byou\s+(?:did\s*not|didn't|do\s*not|don't|never|have\s*not|haven't|had\s*not|hadn't)\s+(?:even\s+|actually\s+|once\s+)?(re-?raise[ds]?|raise[ds]?|call(?:ed|s)?|fold(?:ed|s)?|check(?:ed|s)?|bet)\b/gi;
/** "Raising with ace-king brings you success": an outcome credited to an action. */
const ACTION_OUTCOME =
  /\b(re-?raising|raising|calling|folding|checking|betting)\b[^.!?;]*?\b(?:brings?|brought|leads? to|led to|wins?|won|pays? off|paid off|works?|worked|earns?|earned|gets? you|got you|gives? you|gave you)\b/gi;

export interface PlayedAction {
  round: Round;
  action: string;
}

/**
 * Claims about what the player did must match what the player did: "you raised" when the player only
 * called is rejected, and so is "Raising with ace-king brings you success" on a hand without a raise.
 * A clause that names one round is held to that round. Advice and "if…" clauses are not claims.
 */
export function checkPlayedClaims(field: string, played: readonly PlayedAction[]): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const scoped of clausesOf(field)) {
    const { text: clause, rounds } = scoped;
    let pool = rounds.length === 1 ? played.filter((entry) => entry.round === rounds[0]) : played;
    if (rounds.length === 0 && scoped.afterFlop) pool = played.filter((entry) => entry.round !== 'preflop');
    const taken = new Set(pool.map((entry) => classOf(entry.action)));
    for (const match of clause.matchAll(PLAYER_CLAIM)) {
      const before = clause.slice(0, match.index);
      if (HYPOTHETICAL.test(before)) continue;
      if (!taken.has(classOf(match[1] ?? ''))) problems.push({ kind: 'played', found: clause.trim() });
    }
    // "You did not call on the turn" is false when the player called there.
    for (const match of clause.matchAll(NEGATED_CLAIM)) {
      const before = clause.slice(0, match.index);
      if (HYPOTHETICAL.test(before)) continue;
      if (taken.has(classOf(match[1] ?? ''))) problems.push({ kind: 'played', found: clause.trim() });
    }
    if (HYPOTHETICAL.test(clause)) continue;
    for (const match of clause.matchAll(ACTION_OUTCOME)) {
      if (!taken.has(classOf(match[1] ?? ''))) problems.push({ kind: 'played', found: clause.trim() });
    }
  }
  return problems;
}

const LOSS_CLAIM =
  /\b(lose|loses|losing|lost|cost|costs|costing|gave up|give up|gives up|giving up)\s+(?:you\s+)?(?:about\s+|around\s+|roughly\s+|nearly\s+|almost\s+|over\s+)?(\d+(?:,\d{3})*(?:\.\d+)?)\s+chips?\b/gi;
const CAUSE = /\b(?:as a result|because|due to|leads? to|led to|leading to|resulting in|results in|caused|causes|which is why|that is why|this is why|so you lost|thanks to)\b/i;

export interface LossFacts {
  /** Results of whole hands (one hand, or groups of hands in a review), as positive chip amounts. */
  results: readonly number[];
  /** Estimated costs of single decisions. */
  costs: readonly number[];
  /** Chips put in differently from the plan on decisions with no estimated cost, when the hand lost at least that much: a cost, but never a loss. */
  putInDifferently?: readonly number[];
}

/**
 * A loss in chips must be a loss the facts give: "cost" and "gave up" only with an estimated cost of a
 * decision, "lost" also with a hand's result. A whole hand's result is never caused by one decision, so a
 * result next to "as a result", "leads to" or "because" is rejected: "As a result, you lost 184 chips".
 */
export function checkLossClaims(field: string, facts: LossFacts): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const sentence of field.split(SENTENCE_END)) {
    for (const match of sentence.matchAll(LOSS_CLAIM)) {
      const verb = (match[1] ?? '').toLowerCase();
      const amount = parseNumber(match[2] ?? '');
      const isCost = facts.costs.includes(amount);
      const isResult = facts.results.includes(amount);
      const costVerb = verb.startsWith('cost') || verb.startsWith('gave') || verb.startsWith('give');
      if (costVerb ? !isCost && !(facts.putInDifferently ?? []).includes(amount) : !isCost && !isResult) problems.push({ kind: 'blame', found: sentence.trim() });
      else if (!isCost && isResult && CAUSE.test(sentence)) problems.push({ kind: 'blame', found: sentence.trim() });
    }
  }
  return problems;
}

const LABEL = /\b(?:mistake|decision|leak|step)\s+(?:#\s*)?\d+\b/gi;

/** Labels from the facts ("Decision 2", "Mistake 1") are for the model, not for the player. */
export function checkLabels(field: string): VerificationProblem[] {
  return [...field.matchAll(LABEL)].map((match) => ({ kind: 'label' as const, found: match[0] }));
}

const REASON_START = /\b(?:because|since|due to)\b/i;
const MENTIONS_PLAN = /\b(?:plan|chart|rule|starting-hand)\b/i;
const CHART = /\b(?:chart|starting-hand|starting hand)\b/i;
const PERCENT = /(\d+(?:\.\d+)?)\s*(?:%|percent\b)/gi;

/**
 * A reason given for the plan may only use the numbers of the decisions that differed from it on the
 * rounds the sentence is about ("the chart" is before the flop). "The chart leaves out this hand
 * because your chance to win is only 28%" fails when 28% belongs to another round.
 */
export function checkReasons(field: string, reasonPercents: (rounds: readonly Round[] | null) => ReadonlySet<number>): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const sentence of field.split(SENTENCE_END)) {
    const start = REASON_START.exec(sentence);
    if (start === null || !MENTIONS_PLAN.test(sentence)) continue;
    // The rounds the sentence is about: those it names, and before the flop when it names the chart.
    const scope = new Set(roundsNamed(sentence));
    if (CHART.test(sentence)) scope.add('preflop');
    const allowed = reasonPercents(scope.size === 0 ? null : [...scope]);
    const reason = sentence.slice(start.index);
    for (const match of reason.matchAll(PERCENT)) {
      if (!allowed.has(parseNumber(match[1] ?? ''))) problems.push({ kind: 'reason', found: sentence.trim() });
    }
  }
  return problems;
}

/** "you wanted", "you hoped": the facts hold what the player did, never why, so a motive is always invented. */
const MOTIVE = /\byou\s+(?:wanted|hoped|thought|felt|believed|expected|were hoping|were trying|were afraid)\b/i;

/** Rejects a sentence that gives the player a motive. */
export function checkMotives(field: string): VerificationProblem[] {
  return field
    .split(SENTENCE_END)
    .filter((sentence) => MOTIVE.test(sentence))
    .map((sentence) => ({ kind: 'reason' as const, found: sentence.trim() }));
}

/** The words that may stand between what the player did and "because": the plan's own rule, chart or limit. */
const PLAN_WORDS = /\b(?:plan|chart|rule|rules|limit)\b/i;
const ACTION_BECAUSE = new RegExp(
  `(?:\\byou\\s+(?:also\\s+|then\\s+|just\\s+|only\\s+|still\\s+)?|\\band\\s+|,\\s*)(re-?raised|raised|called|folded|checked|bet)\\b([^.!?]*?)\\b(?:because|since|due to)\\b`,
  'gi',
);

export interface DecisionAction {
  round: Round;
  action: string;
  /** The decision differed from the plan. */
  differed: boolean;
}

/**
 * "You called … because …": the facts hold what the player did, never why. A reason that follows what
 * the player did belongs to the plan, so "plan", "chart" or "rule" has to come between the two. Held
 * only for the actions of decisions that differed from the plan, on the rounds the sentence names:
 * "You folded because the rule says so" is true on a decision that matched.
 */
export function checkActionReasons(field: string, decisions: readonly DecisionAction[]): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const sentence of field.split(SENTENCE_END)) {
    const rounds = roundsNamed(sentence);
    for (const match of sentence.matchAll(ACTION_BECAUSE)) {
      if (HYPOTHETICAL.test(sentence.slice(0, match.index))) continue;
      if (PLAN_WORDS.test(match[2] ?? '')) continue;
      const taken = classOf(match[1] ?? '');
      const applies = decisions.some(
        (decision) => decision.differed && classOf(decision.action) === taken && (rounds.length === 0 || rounds.includes(decision.round)),
      );
      if (applies) problems.push({ kind: 'reason', found: sentence.trim() });
    }
  }
  return problems;
}

/** The percentages the facts give one decision, by what they measure. */
export interface RoundFigures {
  round: Round;
  win: number | null;
  price: number | null;
  other: readonly number[];
}

const WIN_CUE = /chance to win|win odds|you win|win chance/gi;
const PRICE_CUE = /call price/gi;

const ANY_ROUND = /\b(?:before the flop|pre-?flop|on the flop|flop|turn|river)\b/gi;

/** What a percentage in a sentence measures, from the nearest cue before it, within the part of the sentence about its own round. */
function figureKind(sentenceBefore: string): 'win' | 'price' | null {
  const lastRound = [...sentenceBefore.matchAll(ANY_ROUND)].at(-1);
  const before = lastRound === undefined ? sentenceBefore : sentenceBefore.slice(lastRound.index + lastRound[0].length);
  const lastIndex = (pattern: RegExp): number => Math.max(-1, ...[...before.matchAll(pattern)].map((match) => match.index));
  const win = lastIndex(WIN_CUE);
  const price = lastIndex(PRICE_CUE);
  if (Math.max(win, price) < 0 || before.length - Math.max(win, price) > 90) return null;
  return win > price ? 'win' : 'price';
}

/**
 * A percentage in a sentence that names a round must be one of that round's own figures, and a figure
 * given once for several rounds ("on the turn and on the flop your chance to win was 13% while the call
 * price was 28%") must be true for each of them. Sentences that name no round are left to the membership check.
 */
export function checkRoundFigures(field: string, figures: readonly RoundFigures[]): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const sentence of field.split(SENTENCE_END)) {
    const rounds = roundsNamed(sentence);
    if (rounds.length === 0) continue;
    const named = figures.filter((figure) => rounds.includes(figure.round));
    const owned = new Set(named.flatMap((figure) => [figure.win, figure.price, ...figure.other]));
    const byKind: Record<'win' | 'price', number[]> = { win: [], price: [] };
    let wrong = false;
    let unlabelled = 0;
    for (const match of sentence.matchAll(PERCENT)) {
      const value = parseNumber(match[1] ?? '');
      if (!owned.has(value)) wrong = true;
      const kind = figureKind(sentence.slice(0, match.index));
      if (kind === null) unlabelled += 1;
      else byKind[kind].push(value);
    }
    // Only when every figure says what it measures is a figure given once for several rounds a claim about all of them.
    if (rounds.length >= 2 && unlabelled === 0) {
      for (const kind of ['win', 'price'] as const) {
        const values = new Set(byKind[kind]);
        const [only] = [...values];
        if (values.size !== 1 || only === undefined) continue;
        const missing = rounds.some((round) => !figures.some((figure) => figure.round === round && figure[kind] === only));
        if (missing) wrong = true;
      }
    }
    if (wrong) problems.push({ kind: 'reason', found: sentence.trim() });
  }
  return problems;
}

const ORDER_PHRASE = /\bact(?:ed|s|ing)?\s+(?:last|after the raiser)\b/i;

/** Acting last, or after the raiser, is an advantage: given as a reason for a fold it teaches the opposite. */
export function checkOrderReasons(field: string): VerificationProblem[] {
  return field
    .split(SENTENCE_END)
    .filter((sentence) => {
      const reason = REASON_START.exec(sentence);
      const order = ORDER_PHRASE.exec(sentence);
      return reason !== null && order !== null && order.index > reason.index && /\bfold/i.test(sentence);
    })
    .map((sentence) => ({ kind: 'reason' as const, found: sentence.trim() }));
}

const SENTENCES = /(?<=[.!?])\s+/;

export interface TakeLimits {
  maxChars: number;
  maxSentences: number;
  maxWordsPerSentence: number;
}

/** The coach's take is short: a few sentences, none of them a paragraph of its own. */
export function checkTakeLength(take: string, limits: TakeLimits): VerificationProblem[] {
  const sentences = take.trim().split(SENTENCES).filter((sentence) => sentence !== '');
  const tooLong = take.trim().length > limits.maxChars || sentences.length > limits.maxSentences;
  const words = sentences.find((sentence) => sentence.split(/\s+/).length > limits.maxWordsPerSentence);
  if (tooLong) return [{ kind: 'length', found: take.trim() }];
  return words === undefined ? [] : [{ kind: 'length', found: words }];
}

/**
 * A take that is over its limits is cut back to its first sentences, as many as fit (at most `maxSentences`,
 * `maxChars` characters, `maxWordsPerSentence` words each). Returns the take unchanged when it is within its
 * limits, and also when not even its first sentence fits: that take is rejected, not cut. The cut text is
 * only a candidate; the whole checker still runs on it.
 */
export function shortenTake(take: string, limits: TakeLimits): string {
  const text = take.trim();
  if (checkTakeLength(text, limits).length === 0) return text;
  const kept: string[] = [];
  for (const sentence of text.split(SENTENCES).filter((part) => part !== '')) {
    const next = [...kept, sentence].join(' ');
    if (kept.length >= limits.maxSentences || next.length > limits.maxChars || sentence.split(/\s+/).length > limits.maxWordsPerSentence) break;
    kept.push(sentence);
  }
  return kept.length === 0 ? text : kept.join(' ');
}

/** A bet or raise said to break a rule about calling or folding: "betting would violate the rule of only calling small bets". */
const AGGRESSION_BREAKS_RULE =
  /\b(?:bet|bets|betting|raise|raises|raising)\b[^.;!?]*\b(?:violat\w*|break|breaks|broke|breaking|breach\w*|contradict\w*|conflict\w*|goes against|go against)\b[^.;!?]*?\brule\b[^.;!?]*?\b(call|calls|calling|fold|folds|folding)\b/i;

/**
 * A rule about calling or folding is no reason for a bet or a raise unless the plan itself called or folded
 * somewhere in this hand: "The plan advised checking since betting would violate the rule of only calling small
 * bets" mixes a calling rule into a betting decision, when the plan never called. Where the plan did call (or
 * fold), "betting broke the rule of only calling small bets" is a true reason and passes.
 */
export function checkRuleForAction(take: string, planActions: readonly string[]): VerificationProblem[] {
  const planned = new Set(planActions.map(actionWord));
  const problems: VerificationProblem[] = [];
  for (const sentence of take.split(SENTENCES)) {
    const named = AGGRESSION_BREAKS_RULE.exec(sentence)?.[1];
    if (named !== undefined && !planned.has(actionWord(named))) problems.push({ kind: 'reason', found: sentence.trim() });
  }
  return problems;
}

/** The first word of the advice, after an opening such as "Next time,". */
const LEAD_WORD = /^\s*(?:(?:next time|next hand|in your next hands?|from now on|in the future)\s*,?\s*)?([a-z][a-z-]*)/i;

/**
 * The take's last sentence is its lesson: it names the action the plan took at the selected review focus
 * mistake and does not open with a different action ("Fold weak hands to raises" after a hand whose
 * mistake was not raising aces is rejected). No check when every decision matched.
 */
export function checkLessonAction(take: string, planAction: string | null): VerificationProblem[] {
  if (planAction === null) return [];
  const lesson = take.trim().split(SENTENCES).filter((sentence) => sentence !== '').at(-1) ?? '';
  const named = [...lesson.matchAll(ACTION_WORD)].map((match) => actionWord(match[1] ?? ''));
  if (!named.includes(planAction)) return [{ kind: 'offTopic', found: lesson }];
  const lead = LEAD_WORD.exec(lesson)?.[1] ?? '';
  const leadIsAction = new RegExp(ACTION_WORD.source, 'i').test(lead);
  return leadIsAction && actionWord(lead) !== planAction ? [{ kind: 'offTopic', found: lesson }] : [];
}

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A study plan's summary must name a pattern (a seat, a kind of hand, a round) as a whole word, not only repeat the totals. */
export function checkPattern(summary: string, patternTerms: readonly string[]): VerificationProblem[] {
  if (patternTerms.length === 0) return [];
  const named = patternTerms.some((term) => new RegExp(`\\b${escapeRegExp(term)}\\b`, 'i').test(summary));
  return named ? [] : [{ kind: 'restate', found: summary }];
}

/** Number words: a count or an amount spelled out. "One" stays allowed ("one lesson"). */
const NUMBER_WORDS =
  /\b(?:zero|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundreds?|thousands?|percent)\b/gi;
/** Rank words and their plurals, apart from the number words above: "ace", "kings", "deuce". */
const RANK_NAMES = /\b(?:aces?|kings?|queens?|jacks?|deuces?|trey|treys)\b/gi;
const SUIT_NAMES = /\b(?:spades?|hearts?|diamonds?|clubs?)\b/gi;
const ANY_SUIT_SYMBOL = /[♠♥♦♣♤♡♢♧]/gu;
/** Shorthand for starting hands: "AK", "KQs", "AJo". */
const HAND_SHORTHAND = /\b[AKQJT]{2}[so]?\b/g;

/**
 * The model's take holds no number, percentage, chip amount or card of its own: the computed body above
 * it already holds every one of them, and a take can only link the mistakes and give the lesson in words.
 * A digit, a spelled-out number, a rank word ("king", "nine", "pair of tens"), a suit or a suit symbol
 * is rejected, whatever it says.
 */
export function checkTakeLiterals(take: string): VerificationProblem[] {
  const found: string[] = [];
  for (const match of take.matchAll(/\d[\d,.]*%?|%/g)) found.push(match[0]);
  for (const pattern of [NUMBER_WORDS, RANK_NAMES, SUIT_NAMES, ANY_SUIT_SYMBOL, HAND_SHORTHAND, LETTER_CARD]) {
    for (const match of take.matchAll(pattern)) found.push(match[0]);
  }
  return found.map((text) => ({ kind: 'literal' as const, found: text }));
}

const HYPOTHETICAL_BEFORE_MODAL = /\b(?:if|unless|when|whenever|until)\b/i;
const ACT_SRC = '(re-?rais(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|fold(?:s|ed|ing)?|call(?:s|ed|ing)?|check(?:s|ed|ing)?|bet(?:s|ting)?)';
const QUOTED_LIMIT = '(?![^.!?;]{0,40}?\\b(?:only|up to)\\b)';
/** "Fold to a bet", "Never call", "Next time, don't raise": an order, at the start of a clause. */
const IMPERATIVE = new RegExp(
  `^\\s*(?:(?:and|but|so|then|also|instead)\\s+)?(?:(?:next time|next hand|in your next hands?|from now on|in the future|in future)\\s*)?(?:(never|do not|don't|do n't|please)\\s+|(?:always|just|simply|only)\\s+)?(?<verb>re-?raise|raise|fold|call|check|bet)\\b(?!\\s+(?:price|prices))`,
  'i',
);
/** "you should fold", "you must not call". */
const MODAL_ADVICE = new RegExp(`\\byou\\s+(?:should|must|need to|ought to|have to)\\s+(not\\s+|never\\s+)?${ACT_SRC}\\b`, 'gi');
const MODAL_NOT = /\byou\s+(?:shouldn't|mustn't|should not)\s+(re-?rais(?:e|es|ed|ing)|rais(?:e|es|ed|ing)|fold(?:s|ed|ing)?|call(?:s|ed|ing)?|check(?:s|ed|ing)?|bet(?:s|ting)?)\b/gi;
/** "The plan folds", "the chart never calls". */
const PLAN_VERB = new RegExp(
  `\\b(?:plan|chart)\\s+(?:(does\\s+not|doesn't|did\\s+not|didn't|never)\\s+)?(fold|call|check|bet|raise|re-?raise)(?:s|ed|d)?\\b(?!\\s+(?:price|prices|for))${QUOTED_LIMIT}`,
  'gi',
);
/** "The plan recommends raising", "the plan says to fold", "the plan is not to call". */
const PLAN_REPORT = new RegExp(
  `\\b(?:plan|chart)\\s+(?:recommend|suggest|advis?e|say|said|want|prefer|favou?r|is|was)(?:s|ed|d)?\\s+(?:you\\s+)?(?:to\\s+)?(not\\s+|never\\s+)?${ACT_SRC}\\b${QUOTED_LIMIT}`,
  'gi',
);

export interface PlanSpot {
  round: Round;
  /** What the plan does at this decision. */
  plan: string;
}

interface Advice {
  action: ActionClass;
  negative: boolean;
  text: string;
}

function adviceIn(clause: string): Advice[] {
  const found: Advice[] = [];
  const lead = IMPERATIVE.exec(clause);
  const verb = lead?.groups?.verb;
  if (lead !== null && verb !== undefined) {
    const negative = /^(?:never|do not|don't|do n't)$/i.test(lead[1] ?? '');
    found.push({ action: classOf(verb), negative, text: clause.trim() });
  }
  const modalNot = (match: RegExpMatchArray): boolean => /\bnot\b|\bnever\b/i.test(match[1] ?? '');
  for (const match of clause.matchAll(MODAL_ADVICE)) {
    if (HYPOTHETICAL_BEFORE_MODAL.test(clause.slice(0, match.index))) continue;
    found.push({ action: classOf(match[2] ?? ''), negative: modalNot(match), text: clause.trim() });
  }
  for (const match of clause.matchAll(MODAL_NOT)) found.push({ action: classOf(match[1] ?? ''), negative: true, text: clause.trim() });
  for (const match of clause.matchAll(PLAN_VERB)) {
    if (/^(?:if|unless|when|whenever)\b/i.test(clause.slice(0, match.index).trim())) continue;
    found.push({ action: classOf(match[2] ?? ''), negative: match[1] !== undefined, text: clause.trim() });
  }
  for (const match of clause.matchAll(PLAN_REPORT)) {
    if (/^(?:if|unless|when|whenever)\b/i.test(clause.slice(0, match.index).trim())) continue;
    found.push({ action: classOf(match[2] ?? ''), negative: modalNot(match), text: clause.trim() });
  }
  return found;
}

/**
 * Advice and statements of the plan's action must agree with the plan at that spot. A clause that names a
 * round is held to the plan's action in that round; one that names none is held to every round for what the plan
 * does ("the plan folds") and to the selected review focus for what to avoid ("never fold"). So "Never fold to a bet when
 * you have nothing" fails when the plan folds there, and "The plan recommends raising with nothing on the turn" fails
 * when the plan folds on the turn.
 */
export function checkAdvice(field: string, spots: readonly PlanSpot[], lessonPlan: string | null): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  const allPlanned = new Set(spots.map((spot) => classOf(spot.plan)));
  const lessonClass = lessonPlan === null ? null : classOf(lessonPlan);
  for (const scoped of scopedClauses(field, /,|;|\bbut\b/i)) {
    for (const advice of adviceIn(scoped.text)) {
      const there = scoped.rounds.length === 0 ? null : spots.filter((spot) => scoped.rounds.includes(spot.round));
      let contradicts: boolean;
      if (advice.negative) {
        contradicts = there === null ? lessonClass === advice.action : there.some((spot) => classOf(spot.plan) === advice.action);
      } else {
        contradicts = there === null ? !allPlanned.has(advice.action) : !there.some((spot) => classOf(spot.plan) === advice.action);
      }
      if (contradicts) problems.push({ kind: 'advice', found: advice.text });
    }
  }
  return problems;
}

/**
 * Things the app never computes, given as a reason: what the agents see or know, luck, bluffing, image.
 * "The plan folds because the agents can see your cards" has no basis in the facts.
 */
const UNCOMPUTED_REASON =
  /\b(?:agents?|opponents?|others?|players?|they|everyone|nobody|someone)\s+(?:can\s+|could\s+|will\s+|would\s+|may\s+|might\s+|already\s+|probably\s+)?(?:see|sees|saw|know|knows|knew|notice|notices|sense|senses|watch|watches|guess|guesses|read|reads|tell|tells)\b|\b(?:bluff\w*|tilt\w*|luck\w*|unlucky|fate|reputation|table image|mood|intimidat\w*|psycholog\w*|momentum|hunch|gut feeling)\b/i;

/** A reason ("because…", "since…") may not rest on something the app never computes. */
export function checkUncomputedReasons(field: string): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  for (const sentence of field.split(SENTENCE_END)) {
    const start = REASON_START.exec(sentence);
    if (start !== null && UNCOMPUTED_REASON.test(sentence.slice(start.index))) problems.push({ kind: 'reason', found: sentence.trim() });
  }
  return problems;
}

/** A player's Practice record for one drill, as the facts give it. */
export interface PracticeScore {
  drill: string;
  topic: string | null;
  answered: number;
  correct: number;
}

/** The counts the facts give for one kind of mistake: how often, in how many hands, and in which seats, rounds and hand kinds. */
export interface PatternCounts {
  drill: string;
  counts: readonly number[];
}

export interface PlanBindings {
  /** Practice records by drill and topic; a topic with no answers has `answered` 0. */
  scores: readonly PracticeScore[];
  /** The counts of each kind of mistake. */
  patterns: readonly PatternCounts[];
  /** Counts that belong to no single pattern: all hands, all decisions, all mistakes. */
  totals: readonly number[];
  /** The Practice drills' names as the facts write them. */
  drills: readonly string[];
}

/** "1 of 2 answers right", "24 of 24 right": a Practice score; "3 of the 3 hands" is a count. */
const OF_PAIR = /(\d+)\s+of\s+(?:your\s+|the\s+)?(\d+)(\s+(?:practice\s+)?(?:answers?|questions?))?(\s+(?:right|correct))?/gi;
const SCORE_LEAD = /(?:you\s+(?:have|got|scored|answered|are at)|where you have|your score|score of)\s*$/i;
const PERCENT_RIGHT = /(\d+)\s*(?:%|percent)\s+(?:of\s+(?:your\s+)?(?:answers?\s+)?)?(?:right|correct)\b|\b(?:right|correct)\s+(?:\w+\s+){0,2}?(\d+)\s*(?:%|percent)/gi;
const ANSWERS_RIGHT = /(\d+)\s+(?:practice\s+)?(?:answers?|questions?)\s+(?:right|correct)\b/gi;
const ANSWER_COUNT = /(\d+)\s+(?:practice\s+)?(?:answers?|questions?)\b/gi;
const COUNT_CLAIM = /(\d+)(?:\s+of\s+(?:the\s+|your\s+|these\s+)?(\d+))?\s+(?:[a-z-]+\s+){0,3}?(?:times?|hands?|mistakes?|decisions?|calls?|folds?|raises?|leaks?)\b/gi;

/**
 * Binds the numbers of a study plan to their meaning. A Practice score ("1 of 2 answers right", "50% right",
 * "5 answers") must match a non-empty record for the drill and, when named, the topic. A standalone zero answer
 * count is accepted only when that scope has no recorded answers; it is never a zero score. A count of hands, times
 * or mistakes must be a count the facts give for the patterns of that drill, or a total. A number that is somewhere
 * in the facts, but means something else here, fails: "Before Flop drill: you got 24 of 24 answers right" with no
 * answers in Practice.
 */
export function checkPlanBindings(field: string, bindings: PlanBindings): VerificationProblem[] {
  const problems: VerificationProblem[] = [];
  const named = bindings.drills.filter((drill) => field.toLowerCase().includes(drill.toLowerCase()));
  const inScope = <Item extends { drill: string }>(items: readonly Item[]): Item[] =>
    named.length === 0 ? [...items] : items.filter((item) => named.some((drill) => drill.toLowerCase() === item.drill.toLowerCase()));
  const normalizeScopeName = (value: string): string => value
    .toLowerCase()
    .replace(/[·•]/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/gu, ' ');
  const normalizedField = ` ${normalizeScopeName(field)} `;
  const knownTopics = [...new Set(bindings.scores.flatMap((score) => score.topic === null ? [] : [score.topic]))];
  const namedTopics = knownTopics.filter((topic) => normalizedField.includes(` ${normalizeScopeName(topic)} `));
  const referentialTopic = /\b(?:this|that|the same)\s+topic\b/iu.test(field);
  const explicitUnknownTopic = /\btopic\b/iu.test(field) && namedTopics.length === 0 && !referentialTopic;
  const scopedScores = inScope(bindings.scores).filter((score) => {
    if (explicitUnknownTopic) return false;
    if (namedTopics.length === 0) return true;
    const topic = score.topic;
    return topic !== null && namedTopics.some((name) => normalizeScopeName(name) === normalizeScopeName(topic));
  });
  // A zero answer count is valid data, but it is not a correctness score (0 of 0, 0%, etc.).
  const scoredPractice = scopedScores.filter((score) => score.answered > 0);
  const flag = (kind: 'practice' | 'count', found: string): number => problems.push({ kind, found: found.trim() });
  let rest = field;

  rest = rest.replace(OF_PAIR, (whole: string, first: string, second: string, answers: string | undefined, right: string | undefined, offset: number) => {
    const isScore = answers !== undefined || right !== undefined || SCORE_LEAD.test(field.slice(Math.max(0, offset - 24), offset));
    if (!isScore) return whole;
    if (!scoredPractice.some((score) => score.correct === Number(first) && score.answered === Number(second))) flag('practice', whole);
    return ' ';
  });
  rest = rest.replace(PERCENT_RIGHT, (whole: string, before: string | undefined, after: string | undefined) => {
    const value = Number(before ?? after);
    if (!scoredPractice.some((score) => Math.round((score.correct / score.answered) * 100) === value)) flag('practice', whole);
    return ' ';
  });
  rest = rest.replace(ANSWERS_RIGHT, (whole: string, count: string) => {
    if (!scoredPractice.some((score) => score.correct === Number(count))) flag('practice', whole);
    return ' ';
  });
  rest = rest.replace(ANSWER_COUNT, (whole: string, count: string, offset: number) => {
    const value = Number(count);
    const questionCount = /\bquestions?\b/iu.test(whole);
    const before = rest.slice(Math.max(0, offset - 36), offset);
    const after = rest.slice(offset + whole.length, offset + whole.length + 36);
    const questionWasAnswered = /\banswered\s*$/iu.test(before) || /^\s+(?:(?:have|has|were|are|been)\s+)*(?:answered|attempted)\b/iu.test(after);
    const matchesAnswerCount = value === 0
      ? scopedScores.length > 0 && scopedScores.every((score) => score.answered === 0)
      : scopedScores.some((score) => score.answered === value);
    if (!matchesAnswerCount || (value === 0 && questionCount && !questionWasAnswered)) flag('practice', whole);
    return ' ';
  });

  const counts = new Set<number>([...bindings.totals, ...inScope(bindings.patterns).flatMap((pattern) => pattern.counts)]);
  for (const match of rest.matchAll(COUNT_CLAIM)) {
    const claimed = [match[1], match[2]].flatMap((value) => (value === undefined ? [] : [Number(value)]));
    if (claimed.some((value) => !counts.has(value))) flag('count', match[0]);
  }
  return problems;
}

export interface ReplyShape {
  /** Field names that must hold non-empty strings, with their longest allowed length. */
  fields: Readonly<Record<string, number>>;
  /** Field names that must hold finite JSON integers; the caller checks them against local facts. */
  integerFields?: readonly string[];
  /** Reject undeclared keys for structured tasks whose answer must have a fixed shape. */
  exactFields?: boolean;
  /** Fields that are cut back instead of rejected when too long; each gets the reply's text and returns the text to check. */
  shorten?: Readonly<Record<string, (value: string) => string>>;
}

/** Reads a JSON reply and returns its string fields in order, or a shape problem. */
export function readReply(
  raw: string,
  shape: ReplyShape,
): { ok: true; values: Record<string, string>; shortened: string[] } | { ok: false; problem: VerificationProblem } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, ''));
  } catch {
    return { ok: false, problem: { kind: 'shape', found: 'reply is not JSON' } };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, problem: { kind: 'shape', found: 'reply is not an object' } };
  }
  const record = parsed as Record<string, unknown>;
  if (shape.exactFields === true) {
    const expected = new Set([...Object.keys(shape.fields), ...(shape.integerFields ?? [])]);
    const unexpected = Object.keys(record).find((name) => !expected.has(name));
    if (unexpected !== undefined) return { ok: false, problem: { kind: 'shape', found: `unexpected field ${unexpected}` } };
  }
  const values: Record<string, string> = {};
  const shortened: string[] = [];
  for (const [name, limit] of Object.entries(shape.fields)) {
    const value = record[name];
    if (typeof value !== 'string' || value.trim() === '') {
      return { ok: false, problem: { kind: 'shape', found: `missing ${name}` } };
    }
    const whole = value.trim();
    const text = shape.shorten?.[name]?.(whole) ?? whole;
    if (text.length > limit) return { ok: false, problem: { kind: 'shape', found: `${name} too long` } };
    if (text !== whole) shortened.push(name);
    values[name] = text;
  }
  for (const name of shape.integerFields ?? []) {
    const value = record[name];
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      return { ok: false, problem: { kind: 'betPrice', found: `${name} was missing or was not a whole number` } };
    }
    values[name] = String(value);
  }
  return { ok: true, values, shortened };
}

/** One short human-readable reason, for the line under a rejected answer. */
export function describeProblem(problem: VerificationProblem): string {
  switch (problem.kind) {
    case 'number':
      return `the AI used the number ${problem.found}, which is not in the facts`;
    case 'card':
      return `the AI named the card ${problem.found}, which is not in this hand`;
    case 'rank':
      return `the AI mentioned ${problem.found}, which is not in this hand`;
    case 'action':
      return `the AI claimed "${problem.found}", which is not the plan`;
    case 'jargon':
      return `the AI used the jargon "${problem.found}"`;
    case 'shape':
      return `the AI reply was unusable (${problem.found})`;
    case 'offTopic':
      return `the AI's tip ("${problem.found}") is not about this hand's mistake`;
    case 'noDrill':
      return `a study step ("${problem.found}") names no Practice drill`;
    case 'played':
      return `the AI claimed something you did not do ("${problem.found}")`;
    case 'blame':
      return `the AI gave a chip loss the facts do not support ("${problem.found}")`;
    case 'reason':
      return `the AI gave a reason the plan does not use ("${problem.found}")`;
    case 'label':
      return `the AI used the internal label "${problem.found}"`;
    case 'restate':
      return 'the AI only repeated the totals';
    case 'literal':
      return `the take contained "${problem.found}"; a take holds no numbers or cards of its own`;
    case 'advice':
      return `the AI's advice ("${problem.found}") does not match what the plan does there`;
    case 'betPrice':
      return 'the proposed bet could not be verified';
    case 'practice':
      return `the study plan gave a Practice score the app does not have ("${problem.found}")`;
    case 'count':
      return `the study plan gave a count that does not belong to that pattern ("${problem.found}")`;
    case 'question':
      return 'it did not select one of the listed hand questions';
    case 'length':
      return `the AI's take was too long ("${problem.found.length > 60 ? `${problem.found.slice(0, 60)}…` : problem.found}")`;
  }
}
