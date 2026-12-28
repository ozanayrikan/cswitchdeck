/** Whether a view stays at its end while text is added to it. */

/** Where a view stood at the last look. */
export type Place = { top: number; rest: number };
type View = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;

/** Close enough to the end for someone on the way down; the end moves on meanwhile. */
const NEAR_END_PX = 80;
/** Positions can be fractions. */
const AT_END_PX = 2;

/** Without the part by which some systems let a view bounce past its end. */
export function placeOf({ scrollTop, scrollHeight, clientHeight }: View): Place {
  const last = Math.max(0, scrollHeight - clientHeight);
  const top = Math.min(Math.max(0, scrollTop), last);
  return { top, rest: last - top };
}

/**
 * Added text leaves the position as it is, so only the user moves it up. When
 * something shrinks, the browser moves it up too, but then to the very end.
 */
export function staysAtEnd(following: boolean, before: Place, now: Place): boolean {
  if (now.rest <= AT_END_PX) return true;
  if (now.top < before.top) return false;
  // When something above grows, the browser moves the view down with it, no nearer to the end.
  const nearer = now.top > before.top && now.rest < before.rest;
  return following || (nearer && now.rest < NEAR_END_PX);
}
