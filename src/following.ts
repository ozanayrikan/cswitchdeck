/** Whether a view stays at its end while text is added to it. */

/** Where a view stood at the last look. */
export type Place = { top: number; rest: number; height: number };
type View = Pick<HTMLElement, "scrollTop" | "scrollHeight" | "clientHeight">;

/** Close enough to the end for someone on the way down; the end moves on meanwhile. */
const NEAR_END_PX = 80;
/** Positions can be fractions. */
const AT_END_PX = 2;

/** Without the part by which some systems let a view bounce past its end. */
export function placeOf({ scrollTop, scrollHeight, clientHeight }: View): Place {
  const last = Math.max(0, scrollHeight - clientHeight);
  const top = Math.min(Math.max(0, scrollTop), last);
  return { top, rest: last - top, height: scrollHeight };
}

/**
 * Added text leaves the position as it is. When something shrinks or is replaced,
 * the browser may move it up, also away from the end if text is added at once. So
 * a move up along with another height is the user's only if `byUser`, that is
 * while they are at the wheel, the keys or the scroll bar.
 */
export function staysAtEnd(following: boolean, before: Place, now: Place, byUser: boolean): boolean {
  if (now.rest <= AT_END_PX) return true;
  if (now.top < before.top) return following && !byUser && now.height !== before.height;
  // When something above grows, the browser moves the view down with it, no nearer to the end.
  const nearer = now.top > before.top && now.rest < before.rest;
  return following || (nearer && now.rest < NEAR_END_PX);
}

/**
 * The system may scroll before the page hears of it; whoever moves the view
 * meanwhile undoes that. So the view is left alone this long after a wish to go up.
 */
export const HANDS_OFF_MS = 250;

const UP_KEYS = ["ArrowUp", "PageUp", "Home"];
export const wantsUp = (event: { deltaY: number } | { key: string; shiftKey: boolean }) =>
  "deltaY" in event
    ? event.deltaY < 0
    : UP_KEYS.includes(event.key) || (event.key === " " && event.shiftKey);

/** Kept in view above the output of a command, for the command itself. */
const COMMAND_PX = 72;

/** How far to scroll so that `output` ends above `end`, without its start leaving the view. */
export const roomFor = (output: { top: number; bottom: number }, end: number) =>
  Math.max(0, Math.min(output.bottom - end, output.top - COMMAND_PX));

type Field = Pick<HTMLTextAreaElement, "scrollHeight" | "scrollTop" | "selectionEnd" | "value"> & {
  style: { height: string };
};

/** Makes a text field as tall as its text, up to `most`; past that, what is being written stays in view. */
export function fitText(field: Field, most: number) {
  const { scrollTop } = field;
  // Measuring takes the field back to its start.
  field.style.height = "auto";
  field.style.height = `${Math.min(field.scrollHeight, most)}px`;
  field.scrollTop = field.selectionEnd === field.value.length ? field.scrollHeight : scrollTop;
}
