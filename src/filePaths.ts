/** Finds what may be the name of a file. Whether it exists is asked later. */

export type Piece = { text: string; path: boolean };

const PART = String.raw`[\p{L}\p{N}_@.+~-]+`;
const LINE = String.raw`(?::\d+){0,2}`;
/** With a folder in it, or a plain name with a usual extension. */
const IN_TEXT = new RegExp(
  String.raw`(?<![\p{L}\p{N}_@.+~/:\\-])(?:(?:~|\.{1,2})?/)?(?:${PART}/)+(?:${PART})?${LINE}` +
    String.raw`|(?<![\p{L}\p{N}_@.+~/:\\-])[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.[a-z][a-z0-9]{0,9}${LINE}(?![\p{L}\p{N}_/])`,
  "gu",
);

/** Splits running text around the names in it. */
export function splitPaths(text: string): Piece[] {
  const pieces: Piece[] = [];
  let end = 0;
  for (const match of text.matchAll(IN_TEXT)) {
    // The full stop of the sentence is not part of the name.
    const name = match[0].replace(/\.+$/, "");
    if (!name) continue;
    if (match.index > end) pieces.push({ text: text.slice(end, match.index), path: false });
    pieces.push({ text: name, path: true });
    end = match.index + name.length;
  }
  if (end < text.length) pieces.push({ text: text.slice(end), path: false });
  return pieces;
}

/** Whether text set as code can be one name; unlike in running text, it may hold spaces. */
export const mayBePath = (text: string) =>
  text.length < 400 &&
  !/[\n<>|*{}$;"`]|:\/\/|^\s|\s$|^-/.test(text) &&
  (text.includes("/") || /\.[A-Za-z][A-Za-z0-9]{0,9}(:\d+){0,2}$/.test(text));

const SHELLS = new Set(["bash", "sh", "zsh", "shell", "console", "terminal", "shellscript"]);

/** What a block of code would do in a shell; null when it is no shell's. */
export function shellBlock(language: string, text: string): string | null {
  const marked = shellCommand(text);
  if (marked || !SHELLS.has(language.toLowerCase())) return marked;
  if (!text.trim() || HIDDEN.test(text)) return null;
  const lines = text.trim().split("\n");
  // With prompts, the lines without one are what the commands said.
  const typed: string[] = [];
  let goesOn = false;
  for (const line of lines) {
    const command: string | undefined = goesOn ? line : /^\s*[$%] (.+)$/.exec(line)?.[1];
    if (command === undefined) continue;
    typed.push(command);
    goesOn = command.endsWith("\\");
  }
  // Where such a text ends and what the command said begins is anyone's guess.
  if (typed.some((command) => command.includes("<<"))) return null;
  return (typed.length > 0 ? typed : lines).join("\n");
}

/** Anything invisible could make the shell do more than what is shown. */
const HIDDEN = /[^\P{C}\n\t]/u;

/** The commands in text where every line starts with `!`, ready for a shell. */
export function shellCommand(text: string): string | null {
  const lines = text.split("\n").filter((line) => line.trim());
  const commands = lines.map((line) => /^\s*!\s+(\S.*)$/.exec(line)?.[1]);
  if (lines.length === 0 || HIDDEN.test(text)) return null;
  return commands.every((command) => command !== undefined) ? commands.join("\n") : null;
}
