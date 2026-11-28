import { describe, expect, it } from 'vitest';
import { phoneDealerAnchor, type Point } from './dealerPlacement';

const CENTRE: Point = { x: 50, y: 52 };
const RADIUS = 37;
const SQUARENESS = 2 / 3;
const SEATS = 6;
const HEIGHT_PER_WIDTH = 1.2;
const PUCK = 20;
const POD = { w: 108, h: 44 };
const OPPONENT_CARDS = { w: 74, h: 46, gap: 8 };
const HERO_CARDS = { w: 96, h: 62, gap: 10 };
const HERO_PUCK: Point = { x: 74, y: 86 };

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const signedPower = (value: number): number => Math.sign(value) * Math.abs(value) ** SQUARENESS;
const box = (cx: number, cy: number, w: number, h: number): Box => ({ left: cx - w / 2, right: cx + w / 2, top: cy - h / 2, bottom: cy + h / 2 });
const overlaps = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

function seatSpot(slot: number): Point {
  const angle = (2 * Math.PI * slot) / SEATS;
  return { x: CENTRE.x - RADIUS * signedPower(Math.sin(angle)), y: CENTRE.y + RADIUS * signedPower(Math.cos(angle)) };
}

/** Pods and cards of every seat, in pixels, for a table container of the given width (hero in slot 0). */
function seatBoxes(width: number): { cards: Box[]; pods: Box[] } {
  const height = width * HEIGHT_PER_WIDTH;
  const cards: Box[] = [];
  const pods: Box[] = [];
  for (let slot = 0; slot < SEATS; slot += 1) {
    const spot = seatSpot(slot);
    const px = (spot.x * width) / 100;
    const py = (spot.y * height) / 100;
    const pod = box(px, py, POD.w, POD.h);
    const fan = slot === 0 ? HERO_CARDS : OPPONENT_CARDS;
    pods.push(pod);
    cards.push(box(px, pod.top - fan.gap - fan.h / 2, fan.w, fan.h));
  }
  return { cards, pods };
}

describe('phoneDealerAnchor', () => {
  // The table is at most 460 px wide and fills a 375 or 390 px screen minus its page margin.
  for (const width of [343, 358, 375, 390, 460]) {
    it(`keeps the dealer puck off every seat's cards and nameplate at ${String(width)} px`, () => {
      const { cards, pods } = seatBoxes(width);
      const height = width * HEIGHT_PER_WIDTH;
      for (let slot = 0; slot < SEATS; slot += 1) {
        const anchor = slot === 0 ? { x: HERO_PUCK.x, y: HERO_PUCK.y, dxPx: 0, dyPx: 0 } : phoneDealerAnchor(seatSpot(slot), CENTRE);
        const puck = box((anchor.x * width) / 100 + anchor.dxPx, (anchor.y * height) / 100 + anchor.dyPx, PUCK, PUCK);
        cards.forEach((hand, seat) => expect(overlaps(puck, hand), `puck of seat ${String(slot)} over cards of seat ${String(seat)}`).toBe(false));
        pods.forEach((pod, seat) => expect(overlaps(puck, pod), `puck of seat ${String(slot)} over nameplate of seat ${String(seat)}`).toBe(false));
      }
    });
  }
});
