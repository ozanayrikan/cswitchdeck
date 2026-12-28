/** The Markdown that Claude writes, parsed into plain data. */

export type Inline =
  | { kind: "text" | "code" | "strong" | "em"; text: string }
  | { kind: "link"; text: string; url: string };

export type Block =
  | { kind: "paragraph" | "quote"; text: string }
  | { kind: "heading"; level: number; text: string }
  | { kind: "code"; language: string; text: string }
  | { kind: "list"; items: { depth: number; marker: string; text: string }[] }
  | { kind: "table"; head: string[]; rows: string[][] }
  | { kind: "rule" };

const FENCE = /^\s*(```+|~~~+)\s*(\S*)/;
const HEADING = /^(#{1,6})\s+(.*)/;
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const QUOTE = /^\s*>\s?(.*)/;

const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll("\\|", "|"));

const startsBlock = (line: string) =>
  [FENCE, HEADING, LIST, RULE, QUOTE].some((pattern) => pattern.test(line));

export function parseBlocks(source: string): Block[] {
  const lines = source.split("\n");
  const blocks: Block[] = [];
  let at = 0;
  const line = () => lines[at] ?? "";
  while (at < lines.length) {
    const fence = FENCE.exec(line());
    const heading = HEADING.exec(line());
    if (!line().trim()) {
      at++;
    } else if (fence) {
      const [, mark = "```", language = ""] = fence;
      const body: string[] = [];
      // An unfinished fence is normal while the answer is still arriving.
      for (at++; at < lines.length && !line().trim().startsWith(mark); at++) body.push(line());
      at++;
      blocks.push({ kind: "code", language, text: body.join("\n") });
    } else if (heading) {
      blocks.push({ kind: "heading", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      at++;
    } else if (RULE.test(line())) {
      blocks.push({ kind: "rule" });
      at++;
    } else if (QUOTE.test(line())) {
      const body: string[] = [];
      for (; QUOTE.test(line()); at++) body.push(QUOTE.exec(line())?.[1] ?? "");
      blocks.push({ kind: "quote", text: body.join("\n") });
    } else if (LIST.test(line())) {
      const items: { depth: number; marker: string; text: string }[] = [];
      for (; at < lines.length; at++) {
        const item = LIST.exec(line());
        const last = items.at(-1);
        if (item) {
          const [, indent = "", bullet = "", text = ""] = item;
          const marker = /\d/.test(bullet) ? bullet : "•";
          items.push({ depth: Math.floor(indent.length / 2), marker, text });
        } else if (last && /^\s+\S/.test(line()) && !FENCE.test(line())) {
          last.text += `\n${line().trim()}`;
        } else if (line().trim() || !LIST.test(lines[at + 1] ?? "")) {
          break;
        }
      }
      blocks.push({ kind: "list", items });
    } else if (line().includes("|") && TABLE_LINE.test(lines[at + 1] ?? "")) {
      const head = cells(line());
      const rows: string[][] = [];
      for (at += 2; line().includes("|"); at++) rows.push(cells(line()));
      blocks.push({ kind: "table", head, rows });
    } else {
      const body = [line()];
      for (at++; line().trim() && !startsBlock(line()); at++) body.push(line());
      blocks.push({ kind: "paragraph", text: body.join("\n") });
    }
  }
  return blocks;
}

const INLINE =
  /(`+)(.+?)\1(?!`)|\*\*(.+?)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(?<![\w*])\*([^*\s](?:[^*]*[^*\s])?)\*(?![\w*])|(https?:\/\/[^\s<>)\]]+[^\s<>)\].,;:!?])/gs;

export function parseInline(source: string): Inline[] {
  const parts: Inline[] = [];
  let end = 0;
  for (const match of source.matchAll(INLINE)) {
    if (match.index > end) parts.push({ kind: "text", text: source.slice(end, match.index) });
    end = match.index + match[0].length;
    const [, , code, strong, label, url, em, bare] = match;
    if (code !== undefined) parts.push({ kind: "code", text: code });
    else if (strong !== undefined) parts.push({ kind: "strong", text: strong });
    else if (label !== undefined && url !== undefined) parts.push({ kind: "link", text: label, url });
    else if (em !== undefined) parts.push({ kind: "em", text: em });
    else if (bare !== undefined) parts.push({ kind: "link", text: bare, url: bare });
  }
  if (end < source.length) parts.push({ kind: "text", text: source.slice(end) });
  return parts;
}
