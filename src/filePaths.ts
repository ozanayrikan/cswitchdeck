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

/** Programs that a line without a language is taken to start; none that also begins a sentence, such as "find". */
const PROGRAMS = new Set(
  (
    "git gh npm npx pnpm yarn bun cargo rustup rustc python python3 pip pip3 pipx uv uvx pytest docker docker-compose " +
    "kubectl helm terraform brew apt apt-get dnf curl wget ssh scp rsync cd ls mkdir cp mv rm chmod chown grep rg sed awk " +
    "tar unzip sudo xattr codesign launchctl systemctl journalctl claude cswap"
  ).split(" "),
);

/** Whether every line starts a known program, apart from comments and lines that go on. */
function looksTyped(text: string): boolean {
  let known = false;
  let goesOn = false;
  for (const line of text.split("\n")) {
    if (!goesOn && /^\s*(#|$)/.test(line)) continue;
    // Values such as `CI=1` may come first. Output often has a colon after the name.
    const program = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*([\w-]+)(?=\s|$)/.exec(line)?.[1];
    if (!goesOn && !PROGRAMS.has(program ?? "")) return false;
    known = true;
    goesOn = line.endsWith("\\");
  }
  return known;
}

/** What a block of code would do in a shell; null when it is no shell's. */
export function shellBlock(language: string, text: string): string | null {
  const marked = shellCommand(text);
  if (marked) return marked;
  if (language ? !SHELLS.has(language.toLowerCase()) : !looksTyped(text)) return null;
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
