/** What a terminal shows, as plain text. */

type Line = { isWrapped: boolean; translateToString(trimRight?: boolean): string };
/** The part of xterm's buffer that is needed here. */
type Screen = {
  type: "normal" | "alternate";
  length: number;
  baseY: number;
  cursorX: number;
  cursorY: number;
  getLine(y: number): Line | undefined;
};

export type ScreenText = {
  text: string;
  /** Lines above it were left out. */
  cut: boolean;
  /** A program such as an editor draws on the whole screen. */
  whole: boolean;
  /** The line of the cursor ends with what usually asks for something. */
  asks: boolean;
};

const QUESTION = /(?:[:?>]|\[[^\]]*\]|\([^)]*\))\s*$/;

export function readScreen(screen: Screen, most: number): ScreenText {
  if (screen.type === "alternate") return { text: "", cut: false, whole: true, asks: false };
  const lines: string[] = [];
  let cut = false;
  // From below, as only the end is wanted. The screen is empty below its last line.
  let below = "";
  for (let y = screen.length - 1; y >= 0; y -= 1) {
    const line = screen.getLine(y);
    if (!line) continue;
    // A line that goes on in the next one fills its row, spaces included.
    const text = line.translateToString(below === "") + below;
    below = line.isWrapped ? text : "";
    if (line.isWrapped || (lines.length === 0 && !text.trim())) continue;
    if (lines.length === most) {
      cut = true;
      break;
    }
    lines.push(text.trimEnd());
  }
  // Many programs begin with an empty line, which only takes up room here.
  while (!cut && lines.at(-1) === "") lines.pop();
  const last = screen.getLine(screen.baseY + screen.cursorY)?.translateToString(true) ?? "";
  const asks = screen.cursorX > 0 && QUESTION.test(last);
  return { text: lines.reverse().join("\n"), cut, whole: false, asks };
}
