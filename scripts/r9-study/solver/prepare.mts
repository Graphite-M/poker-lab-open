import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createRng, formatCard, fullDeck, parseCard, shuffle, type Card } from '../../../src/core/cards';
import { evaluate } from '../../../src/core/evaluate';

const CASE_COUNT = 256;
const CASES_PER_BLOCK = 8;
const RANGE_SIZE = 12;
const fixturePath = resolve('scripts/r9-study/fixtures/river-cases-v1.jsonl');
const manifestPath = resolve('scripts/r9-study/fixtures/river-cases-v1.manifest.json');

interface PublicRiverCase {
  format: 'r9-river-case-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: [string, string];
}

interface PayoffRow {
  format: 'r9-river-payoff-v1';
  id: string;
  block: number;
  index: number;
  seed: number;
  board: string[];
  hero: [string, string];
  rangeSize: number;
  chanceModel: 'uniform-over-legal-range-pairs';
  potChips: 100;
  shoveChips: 100;
  heroRangeHash: string;
  opponentRangeHash: string;
  legalPairCount: number;
  showdown: number[][];
}

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function parseLines(text: string): PublicRiverCase[] {
  const rows = text.trim().split('\n').map((line) => JSON.parse(line) as PublicRiverCase);
  assert.equal(rows.length, CASE_COUNT, 'Expected 256 frozen river cases');
  rows.forEach((row, offset) => {
    assert.equal(row.format, 'r9-river-case-v1');
    assert.equal(row.block, Math.floor(offset / CASES_PER_BLOCK));
    assert.equal(row.index, offset % CASES_PER_BLOCK);
    assert.equal(row.id, `b${String(row.block).padStart(2, '0')}-k${String(row.index).padStart(2, '0')}`);
    assert.equal(row.seed, 53_701_001 + row.block);
    assert.equal(row.board.length, 5);
    assert.equal(row.hero.length, 2);
    const cards = [...row.board, ...row.hero].map(parseCard);
    assert.equal(new Set(cards).size, 7, `${row.id} repeats a public card`);
  });
  return rows;
}

function combos(cards: readonly Card[]): Card[][] {
  const result: Card[][] = [];
  for (let first = 0; first < cards.length - 1; first += 1) {
    for (let second = first + 1; second < cards.length; second += 1) {
      result.push([cards[first] as Card, cards[second] as Card]);
    }
  }
  return result;
}

function shuffleItems<T>(items: T[], random: () => number): T[] {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    const held = items[index] as T;
    items[index] = items[other] as T;
    items[other] = held;
  }
  return items;
}

function hasExactCombo(hands: readonly (readonly Card[])[], candidate: readonly Card[]): boolean {
  return hands.some((hand) => hand.includes(candidate[0] as Card) && hand.includes(candidate[1] as Card));
}

function makeReferenceHeroRange(board: readonly Card[], hero: readonly Card[], seed: number, index: number): Card[][] {
  const random = createRng((Math.imul(seed, 11) + 31 * index) >>> 0);
  const available = fullDeck().filter((card) => !board.includes(card));
  const hands: Card[][] = [[hero[0] as Card, hero[1] as Card]];
  while (hands.length < RANGE_SIZE) {
    const candidate = shuffle([...available], random).slice(0, 2);
    if (!hasExactCombo(hands, candidate)) hands.push(candidate);
  }
  return hands;
}

function hashRange(hands: readonly (readonly Card[])[]): string {
  return sha256(`${hands.map((hand) => hand.map(formatCard).join('')).join('\n')}\n`);
}

function rangeAndPayoffs(rows: readonly PublicRiverCase[]): PayoffRow[] {
  const result: PayoffRow[] = [];
  const rowsByBlock = new Map<number, PublicRiverCase[]>();
  for (const row of rows) rowsByBlock.set(row.block, [...(rowsByBlock.get(row.block) ?? []), row]);

  for (let block = 0; block < 32; block += 1) {
    const blockRows = rowsByBlock.get(block);
    assert.equal(blockRows?.length, CASES_PER_BLOCK, `Block ${String(block)} must contain eight cases`);
    const first = blockRows?.[0];
    assert.ok(first);
    const dealRandom = createRng(first.seed);

    for (const row of blockRows ?? []) {
      const shuffled = shuffle(fullDeck(), dealRandom);
      const board = shuffled.slice(0, 5);
      const hero = shuffled.slice(5, 7);
      const undealt = shuffled.slice(7);
      const opponentRange = shuffleItems(combos(undealt), dealRandom).slice(0, RANGE_SIZE);
      const publicBoard = row.board.map(parseCard);
      const publicHero = row.hero.map(parseCard);
      assert.deepEqual(board, publicBoard, `${row.id} does not match the public board stream`);
      assert.deepEqual(hero, publicHero, `${row.id} does not match the public hero stream`);

      const heroRange = makeReferenceHeroRange(board, hero, row.seed, row.index);
      assert.equal(heroRange.length, RANGE_SIZE);
      assert.equal(opponentRange.length, RANGE_SIZE);
      const boardScores = new Map<string, number>();
      const scoreFor = (hand: readonly Card[]): number => {
        const key = hand.join(',');
        const prior = boardScores.get(key);
        if (prior !== undefined) return prior;
        const score = evaluate([...board, ...hand]);
        boardScores.set(key, score);
        return score;
      };
      const showdown = heroRange.map((heroHand) => opponentRange.map((opponentHand) => {
        if (heroHand.some((card) => opponentHand.includes(card))) return -1;
        const heroScore = scoreFor(heroHand);
        const opponentScore = scoreFor(opponentHand);
        return heroScore === opponentScore ? 0.5 : heroScore > opponentScore ? 1 : 0;
      }));
      const legalPairCount = showdown.flat().filter((share) => share >= 0).length;
      assert.ok(legalPairCount > 0, `${row.id} has no legal range pair`);
      assert.equal(showdown[0]?.filter((share) => share >= 0).length, RANGE_SIZE,
        `${row.id} actual hero must be disjoint from the sampled opponent range`);
      assert.ok(showdown.every((line) => line.some((share) => share >= 0)), `${row.id} has an unreachable hero type`);
      assert.ok(Array.from({ length: RANGE_SIZE }, (_, j) => showdown.some((line) => (line[j] ?? -1) >= 0))
        .every(Boolean), `${row.id} has an unreachable opponent type`);

      result.push({
        format: 'r9-river-payoff-v1',
        id: row.id,
        block,
        index: row.index,
        seed: row.seed,
        board: row.board,
        hero: row.hero,
        rangeSize: RANGE_SIZE,
        chanceModel: 'uniform-over-legal-range-pairs',
        potChips: 100,
        shoveChips: 100,
        heroRangeHash: hashRange(heroRange),
        opponentRangeHash: hashRange(opponentRange),
        legalPairCount,
        showdown,
      });
    }
  }
  assert.equal(result.length, CASE_COUNT);
  return result;
}

function writeStable(path: string, contents: string): void {
  mkdirSync(dirname(path), { recursive: true });
  if (existsSync(path)) {
    assert.equal(readFileSync(path, 'utf8'), contents, `Existing output differs: ${path}`);
  } else {
    writeFileSync(path, contents, { flag: 'wx' });
  }
}

function outputArg(): string {
  const value = process.argv.find((arg) => arg.startsWith('--out='))?.slice('--out='.length);
  return resolve(value ?? 'outputs/r9-river-solver/games.jsonl');
}

const fixtureText = readFileSync(fixturePath, 'utf8');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { fixtureSha256: string; cases: number };
assert.equal(sha256(fixtureText), manifest.fixtureSha256, 'Public case fixture hash differs from its manifest');
assert.equal(manifest.cases, CASE_COUNT);
const rows = parseLines(fixtureText);
const result = rangeAndPayoffs(rows);
const output = `${result.map((row) => JSON.stringify(row)).join('\n')}\n`;
writeStable(outputArg(), output);
process.stdout.write(`${JSON.stringify({ format: 'r9-river-payoff-summary-v1', cases: result.length, fixtureSha256: manifest.fixtureSha256, outputSha256: sha256(output) })}\n`);
