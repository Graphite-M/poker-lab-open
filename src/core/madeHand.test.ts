import { describe, expect, it } from 'vitest';
import { parseCards } from './cards';
import { classifyMadeHand, type MadeHand } from './madeHand';

const made = (hero: string, board: string): MadeHand => classifyMadeHand(parseCards(hero), parseCards(board));

describe('classifyMadeHand', () => {
  it('calls two pair made with both cards strong', () => {
    expect(made('Ah 7d', 'As 7c 2d')).toBe('strong');
  });

  it('calls three of a kind strong when we hold part of it', () => {
    expect(made('7h 7d', '7c Ks 2d')).toBe('strong');
    expect(made('Ah 7d', '7c 7s 2d')).toBe('strong');
  });

  it('calls straights, flushes and full houses strong', () => {
    expect(made('9s 8d', '7h 6c 5d')).toBe('strong');
    expect(made('Ah Kh', '7h 2h 9h')).toBe('strong');
    expect(made('7h 7d', '7c Ks Kd')).toBe('strong');
  });

  it('calls a pair with the highest board card top pair', () => {
    expect(made('Ah Kd', 'As 7c 2d')).toBe('topPair');
    expect(made('Ah 3d', 'As 7c 2d')).toBe('topPair');
  });

  it('calls a pocket pair above the whole board top pair', () => {
    expect(made('Qh Qd', 'Js 7c 2d')).toBe('topPair');
    expect(made('Ah Ad', '7c 7s 2d 2c')).toBe('topPair');
  });

  it('calls any lower pair weak', () => {
    expect(made('Kh 7d', 'As 7c 2d')).toBe('weakPair');
    expect(made('5h 5d', 'As 7c 2d')).toBe('weakPair');
    expect(made('8h 8d', 'Ks Kc 2d')).toBe('weakPair');
    expect(made('5h 5d', '7c 7s 2d 2c')).toBe('weakPair');
  });

  it('keeps a pair classified as a pair even with a draw on top', () => {
    expect(made('Kh 7h', 'Ah 7c 2h')).toBe('weakPair');
  });

  it('ignores pairs and trips that lie entirely on the board', () => {
    expect(made('Ah Qd', '7c 7s 2d')).toBe('nothing');
    expect(made('Ah Qd', '7c 7s 7d')).toBe('nothing');
    expect(made('Ah Qd', '7c 7s 2d 2c')).toBe('nothing');
  });

  it('ignores four of a kind that lies entirely on the board', () => {
    expect(made('3h 4d', '7c 7d 7h 7s')).toBe('nothing');
    expect(made('Ah Kd', '7c 7d 7h 7s 2c')).toBe('nothing');
    expect(made('Ah Ad', '7c 7d 7h 7s 2c')).toBe('nothing');
  });

  it('calls four of a kind strong when we hold part of it', () => {
    expect(made('7h 7d', '7c 7s 2d')).toBe('strong');
    expect(made('7h Kd', '7c 7s 7d')).toBe('strong');
  });

  it('ignores a hand that only plays the board', () => {
    expect(made('2c 3d', 'Ah Kh Qh Jh Th')).toBe('nothing');
    expect(made('Ah Qd', '7c 7s 7d Ks Kd')).toBe('nothing');
  });

  it('calls four to a flush or a straight a draw', () => {
    expect(made('Ah Kh', '7h 2h 9c')).toBe('draw');
    expect(made('9s 8d', '7h 6c 2d')).toBe('draw');
    expect(made('9s 8d', '6h 5c 2d')).toBe('draw');
  });

  it('has no draws once all five board cards are out', () => {
    expect(made('Ah Kh', '7h 2h 9c 3d 4s')).toBe('nothing');
  });

  it('calls unconnected high cards nothing', () => {
    expect(made('As Kd', '7h 6c 2d')).toBe('nothing');
  });

  it('refuses to classify before the flop', () => {
    expect(() => made('As Kd', '')).toThrow();
  });
});
