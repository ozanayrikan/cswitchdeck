import { expect, test } from "vitest";
import { plainHtml, wrapIn, type Piece } from "./copying";

const node = (
  nodeName: string,
  attributes: Record<string, string>,
  ...children: (Piece | string)[]
): Piece => ({
  nodeName,
  nodeValue: null,
  childNodes: children.map((child) =>
    typeof child === "string" ? { nodeName: "#text", nodeValue: child, childNodes: [] } : child,
  ),
  getAttribute: (name) => attributes[name] ?? null,
});

test("copied text keeps its structure and loses its look", () => {
  const style = "background-color: black; color: white";
  const text = node("P", { style, class: "x" }, "a ", node("STRONG", { style }, "b<"), "\nc");
  expect(plainHtml(node("#document-fragment", {}, text))).toBe(
    "<p>a <strong>b&lt;</strong><br>c</p>",
  );
  const row = node("TR", {}, node("TD", { style }, node("SPAN", { style }, "1")));
  expect(plainHtml(node("TABLE", { bgcolor: "black" }, row))).toBe(
    "<table><tr><td>1</td></tr></table>",
  );
});

test("copied text has no controls, and code keeps its lines", () => {
  const code = node("DIV", {}, node("BUTTON", {}, "Kopyala"), node("PRE", {}, "a\n  b"));
  expect(plainHtml(code)).toBe("<div><pre>a\n  b</pre></div>");
  expect(plainHtml(node("svg", {}, "x"))).toBe("");
  expect(plainHtml(node("SPAN", { "aria-hidden": "true" }, "↑"))).toBe("");
  expect(plainHtml(node("DIV", {}, node("SPAN", { class: "marker" }, "1."), "a"))).toBe(
    "<div>1. a</div>",
  );
});

test("only links to the web are copied as links", () => {
  const link = (href: string) => plainHtml(node("A", { href }, "a"));
  expect(link('https://a.b/?c="&d')).toBe('<a href="https://a.b/?c=&quot;&amp;d">a</a>');
  expect(link("javascript:x()")).toBe("<a>a</a>");
});

test("a part of an element is still that element", () => {
  expect(wrapIn([node("CODE", {}), node("SPAN", {}), node("P", {})], "a")).toBe(
    "<p><code>a</code></p>",
  );
});

test("what is folded away is not copied", () => {
  const summary = node("SUMMARY", {}, node("STRONG", {}, "Komut"), node("SPAN", {}, "ls"));
  const body = node("DIV", {}, "gizli");
  const shut = "<div><strong>Komut</strong> ls</div>";
  expect(plainHtml(node("DETAILS", {}, summary, body))).toBe(shut);
  expect(plainHtml(node("DETAILS", { open: "" }, summary, body))).toBe(`${shut}<div>gizli</div>`);
});

test("indents stay outside code too", () => {
  expect(plainHtml(node("DIV", {}, "a:\n  b\n c d"))).toBe(
    "<div>a:<br>&nbsp;&nbsp;b<br>&nbsp;c d</div>",
  );
  const item = node("DIV", { "data-depth": "1" }, node("SPAN", { class: "marker" }, "•"), "a");
  expect(plainHtml(item)).toBe(`<div>${"&nbsp;".repeat(4)}• a</div>`);
});

test("a word of a cell is no table, but several cells are", () => {
  const table = [node("TR", {}), node("TBODY", {}), node("TABLE", {})];
  expect(wrapIn([node("CODE", {}), node("TD", {}), ...table], "a")).toBe("<code>a</code>");
  expect(wrapIn([node("LI", {}), node("UL", {})], "a")).toBe("a");
  expect(wrapIn(table, "<td>a</td><td>b</td>")).toBe(
    "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>",
  );
});

test("removed lines are not struck through, and facts stay apart", () => {
  expect(plainHtml(node("DEL", {}, "- a"))).toBe("- a");
  expect(plainHtml(node("DL", {}, node("DT", {}, "a"), node("DD", {}, "b"), node("P", {})))).toBe(
    "<dl><dt>a</dt><dd>b</dd></dl>",
  );
});
