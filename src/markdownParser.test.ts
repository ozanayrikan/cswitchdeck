import { expect, it } from "vitest";
import { parseBlocks, parseInline } from "./markdownParser";

it("splits the usual blocks", () => {
  const source =
    "# Başlık\nmetin\ndevam\n\n- a\n  - b\n1. c\n\n> alıntı\n\n| x | y |\n|---|---|\n| 1 | 2 |\n\n---\n```ts\nif (a) {\n\n}\n```\nson";
  expect(parseBlocks(source)).toEqual([
    { kind: "heading", level: 1, text: "Başlık" },
    { kind: "paragraph", text: "metin\ndevam" },
    {
      kind: "list",
      items: [
        { depth: 0, marker: "•", text: "a" },
        { depth: 1, marker: "•", text: "b" },
        { depth: 0, marker: "1.", text: "c" },
      ],
    },
    { kind: "quote", text: "alıntı" },
    { kind: "table", head: ["x", "y"], rows: [["1", "2"]] },
    { kind: "rule" },
    { kind: "code", language: "ts", text: "if (a) {\n\n}" },
    { kind: "paragraph", text: "son" },
  ]);
});

it("accepts a code block that is still arriving", () => {
  expect(parseBlocks("```py\nx = 1")).toEqual([{ kind: "code", language: "py", text: "x = 1" }]);
});

it("reads inline marks and leaves code and arithmetic alone", () => {
  expect(parseInline("a **b** `c*d*` [e](https://x.y) *f* 2*3*4")).toEqual([
    { kind: "text", text: "a " },
    { kind: "strong", text: "b" },
    { kind: "text", text: " " },
    { kind: "code", text: "c*d*" },
    { kind: "text", text: " " },
    { kind: "link", text: "e", url: "https://x.y" },
    { kind: "text", text: " " },
    { kind: "em", text: "f" },
    { kind: "text", text: " 2*3*4" },
  ]);
  expect(parseInline("bkz. https://a.b/c.")).toContainEqual({
    kind: "link",
    text: "https://a.b/c",
    url: "https://a.b/c",
  });
});

it("reads tables drawn with lines, but leaves other drawings alone", () => {
  const box = ["┌─────┬────┐", "│ ad  │ ms │", "├─────┼────┤", "│ a   │ 12 │", "│ b   │ 30 │", "└─────┴────┘"].join("\n");
  const table = { kind: "table", head: ["ad", "ms"], rows: [["a", "12"], ["b", "30"]] };
  expect(parseBlocks(box)).toEqual([table]);
  expect(parseBlocks(`\`\`\`\n${box}\n\`\`\``)).toEqual([table]);
  const ruled = ["+---+----+", "| a | b  |", "+---+----+", "| x | on |", "|   | e  |", "+---+----+", "| y | 2  |", "+---+----+"];
  expect(parseBlocks(ruled.join("\n"))).toEqual([{ kind: "table", head: ["a", "b"], rows: [["x", "on e"], ["y", "2"]] }]);
  const drawing = "```\n┌────────┐\n│ client │\n└───┬────┘\n    │\n```";
  expect(parseBlocks(drawing)).toMatchObject([{ kind: "code" }]);
});

it("keeps rows apart when only the total has a border", () => {
  const lines = ["+---+----+", "| a | ms |", "+---+----+", "| x | 1  |", "| y | 2  |", "+---+----+", "| t | 3  |", "+---+----+"];
  expect(parseBlocks(lines.join("\n"))).toMatchObject([{ rows: [["x", "1"], ["y", "2"], ["t", "3"]] }]);
});
