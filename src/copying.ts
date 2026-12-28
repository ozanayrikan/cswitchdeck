/** The part of a DOM node that is needed to write it down. */
export type Piece = {
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<Piece>;
  getAttribute?: (name: string) => string | null;
};

const KEPT = new Set(
  "A B BLOCKQUOTE BR CODE DD DIV DL DT EM H1 H2 H3 H4 H5 H6 HR I LI OL P PRE S STRONG TABLE TBODY TD TH THEAD TR UL".split(
    " ",
  ),
);
const DROPPED = new Set("BUTTON CANVAS IFRAME INPUT SCRIPT SELECT STYLE SVG TEXTAREA".split(" "));

const CELLS = new Set(["TD", "TH", "LI"]);
const HOLDERS = new Set(["TABLE", "TBODY", "THEAD", "TR", "UL", "OL"]);
const INDENT = "&nbsp;".repeat(4);

const escape = (text: string) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Spaces that are shown would otherwise shrink to one, and those that begin a line to none. */
const keepSpaces = (html: string) =>
  html
    .replace(/\t/g, "    ")
    .replace(/\n +| {2,}/g, (run) => run.replace(/ /g, "&nbsp;"))
    .replace(/\n/g, "<br>");

function wrap(piece: Piece, inner: string): string {
  const tag = piece.nodeName.toUpperCase();
  if (tag === "SUMMARY") return inner && `<div>${inner}</div>`;
  if (!KEPT.has(tag)) return inner;
  const name = tag.toLowerCase();
  if (tag === "BR" || tag === "HR") return `<${name}>`;
  // An empty cell still holds its place; other elements are only touched by the selection.
  if (!inner && tag !== "TD" && tag !== "TH") return "";
  const href = tag === "A" ? piece.getAttribute?.("href") : null;
  const link = href && /^(https?|mailto):/i.test(href) ? ` href="${escape(href)}"` : "";
  return `<${name}${link}>${inner}</${name}>`;
}

/** HTML with the structure of what is shown, but not its colours, fonts or controls. */
export function plainHtml(piece: Piece, inPre = false): string {
  const tag = piece.nodeName.toUpperCase();
  if (tag === "#TEXT") {
    const text = escape(piece.nodeValue ?? "");
    return inPre ? text : keepSpaces(text);
  }
  const attribute = (name: string) => piece.getAttribute?.(name) ?? null;
  if (DROPPED.has(tag) || attribute("aria-hidden") === "true") return "";
  let children = Array.from(piece.childNodes);
  if (tag === "DETAILS" && attribute("open") === null) {
    children = children.filter(({ nodeName }) => nodeName.toUpperCase() === "SUMMARY");
  }
  const inner = children
    .map((child) => plainHtml(child, inPre || tag === "PRE"))
    .filter(Boolean)
    // The gaps in a summary and after a marker are only drawn.
    .join(tag === "SUMMARY" ? " " : "");
  const indent = inner && INDENT.repeat(Number(attribute("data-depth") ?? 0));
  return wrap(piece, indent + inner + (inner && attribute("class") === "marker" ? " " : ""));
}

/**
 * `inner` inside the elements that `around` lists from the inside out. A part of
 * one cell or item is only text, not a table or a list.
 */
export function wrapIn(around: Piece[], inner: string): string {
  const tags = around.map(({ nodeName }) => nodeName.toUpperCase());
  const cell = tags.findIndex((tag) => CELLS.has(tag));
  return around
    .filter((_, i) => {
      const tag = tags[i] ?? "";
      return cell < 0 || i < cell || !(CELLS.has(tag) || HOLDERS.has(tag));
    })
    .reduce((html, piece) => wrap(piece, html), inner);
}

/** The selected part of `node`, without what is not shown; a copy would not know that. */
function selected(node: Node, range: Range): Piece | null {
  if (!range.intersectsNode(node)) return null;
  if (node instanceof Element && getComputedStyle(node).display === "none") return null;
  let nodeValue = node.nodeValue;
  if (node instanceof Text) {
    const end = node === range.endContainer ? range.endOffset : node.data.length;
    nodeValue = node.data.slice(node === range.startContainer ? range.startOffset : 0, end);
  }
  return {
    nodeName: node.nodeName,
    nodeValue,
    childNodes: [...node.childNodes].flatMap((child) => selected(child, range) ?? []),
    getAttribute: (name) => (node instanceof Element ? node.getAttribute(name) : null),
  };
}

/**
 * Left alone, the browser copies the look of the app too, and the text arrives
 * elsewhere on a dark background.
 */
export function copyWithoutLook(event: ClipboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  // Fields and the terminal copy plain text by themselves.
  if (event.defaultPrevented || target?.closest("input, textarea, .xterm")) return;
  const selection = getSelection();
  if (!event.clipboardData || !selection?.rangeCount || !selection.toString()) return;
  const range = selection.getRangeAt(0);
  const common = range.commonAncestorContainer;
  const parent = common instanceof Element ? common : common.parentElement;
  const around: Element[] = [];
  for (let element = parent; element && element !== document.body; element = element.parentElement) {
    // Boxes around the selection say nothing about the text.
    if (element.tagName !== "DIV") around.push(element);
  }
  const inPre = around.some(({ tagName }) => tagName === "PRE");
  const parts = common instanceof Element ? [...common.childNodes] : [common];
  const inner = parts
    .flatMap((part) => selected(part, range) ?? [])
    .map((part) => plainHtml(part, inPre))
    .join("");
  event.clipboardData.setData("text/plain", selection.toString());
  // Some programs would read the letters of other languages wrongly without the first part.
  event.clipboardData.setData("text/html", `<meta charset="utf-8">${wrapIn(around, inner)}`);
  event.preventDefault();
}
