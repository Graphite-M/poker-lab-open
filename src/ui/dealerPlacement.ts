export interface Point {
  x: number;
  y: number;
}

/** A seat anchor in percent of the table, plus a pixel nudge, so the puck keeps its distance from cards at any width. */
export interface PuckAnchor {
  x: number;
  y: number;
  dxPx: number;
  dyPx: number;
}

/** Half the seat nameplate width on phones, plus the puck radius and a gap. */
const BESIDE_PX = 68;
/** Below a lower-side seat the puck sits past the nameplate corner, clear of the hero's cards. */
const BELOW_OUT_PX = 34;
const BELOW_PX = 34;
/** Seats this close to the vertical middle count as the top-centre seat. */
const CENTRE_BAND = 6;

/** Phone placement of the dealer puck for an opponent seat; the hero seat has its own fixed spot. */
export function phoneDealerAnchor(spot: Point, centre: Point): PuckAnchor {
  const topCentre = Math.abs(spot.x - centre.x) < CENTRE_BAND && spot.y < centre.y;
  if (topCentre) return { ...spot, dxPx: -BESIDE_PX, dyPx: 0 };
  if (spot.y > centre.y) {
    return { ...spot, dxPx: spot.x < centre.x ? -BELOW_OUT_PX : BELOW_OUT_PX, dyPx: BELOW_PX };
  }
  return { ...spot, dxPx: spot.x < centre.x ? BESIDE_PX : -BESIDE_PX, dyPx: 0 };
}
