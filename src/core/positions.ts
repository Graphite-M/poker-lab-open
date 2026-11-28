/**
 * Where a seat acts relative to the others.
 * Later seats see more decisions before their own, so they may play more hands.
 */
export type PositionGroup = 'early' | 'middle' | 'late' | 'sb' | 'bb';

/**
 * @param offsetFromButton seats clockwise from the button: 0 is the button itself.
 * @param players how many players were dealt in.
 */
export function positionGroup(offsetFromButton: number, players: number): PositionGroup {
  if (!Number.isInteger(players) || players < 2) {
    throw new Error('A hand needs at least two players');
  }
  if (!Number.isInteger(offsetFromButton) || offsetFromButton < 0 || offsetFromButton >= players) {
    throw new Error('The seat is outside the table');
  }
  if (players === 2) return offsetFromButton === 0 ? 'sb' : 'bb';
  if (offsetFromButton === 0) return 'late';
  if (offsetFromButton === 1) return 'sb';
  if (offsetFromButton === 2) return 'bb';

  const seatsUntilButton = players - offsetFromButton;
  if (seatsUntilButton === 1) return 'late';
  if (seatsUntilButton === 2) return 'middle';
  return 'early';
}
