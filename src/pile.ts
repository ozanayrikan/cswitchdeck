/** Snow lying on an edge: heights in pixels, one for each `COLUMN` pixels. */
export const COLUMN = 4;
const MAX_HEIGHT = 16;
/** Steepest step between neighbouring columns before snow slides down. */
const MAX_STEP = 1.2;

export const createPile = (width: number): number[] =>
  Array.from({ length: Math.max(1, Math.round(width / COLUMN)) }, () => 0);

/** Highest the snow can lie at `index`; lower towards the rounded corners. */
function limit(pile: number[], index: number): number {
  const fromEdge = Math.min(index, pile.length - 1 - index);
  return MAX_HEIGHT * Math.min(1, fromEdge / 8);
}

/** Lands a flake of `volume` at `index`, letting it slide to lower neighbours. */
export function land(pile: number[], index: number, volume: number): void {
  let at = Math.min(Math.max(index, 0), pile.length - 1);
  for (;;) {
    const height = pile[at] ?? 0;
    const left = pile[at - 1] ?? Infinity;
    const right = pile[at + 1] ?? Infinity;
    const lower = left <= right ? at - 1 : at + 1;
    if (height - Math.min(left, right) < MAX_STEP) break;
    at = lower;
  }
  pile[at] = Math.min((pile[at] ?? 0) + volume, limit(pile, at));
}
