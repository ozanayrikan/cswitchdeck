import { expect, it } from "vitest";
import type { Item } from "./conversation";
import { asksToGoBack, ownDraft, promptsOf, recallStep, withCleared, type Recall } from "./promptHistory";

const end = (text: string) => ({ selectionStart: text.length, selectionEnd: text.length });
const prompts = ["first", "two\nlines", "/compact"];

it("takes what the user asked, without pictures alone and repeats", () => {
  const user = (text: string) => ({ kind: "user", key: text, text, images: 0 }) as Item;
  const answer: Item = { kind: "text", key: "t", text: "x", streaming: false };
  expect(promptsOf([user("a"), answer, user("a"), user(""), user("b"), user("a")])).toEqual(["a", "b", "a"]);
});

it("goes back and forth and ends at what was being written", () => {
  let now: { recall: Recall | null; text: string } = { recall: null, text: "draft" };
  const press = (key: string, caret = end(now.text)) => {
    const next = recallStep(prompts, now.recall, now.text, key, caret);
    if (next) now = next;
    return next && next.text;
  };
  expect(press("ArrowUp")).toBeNull();
  expect(press("ArrowUp", { selectionStart: 0, selectionEnd: 0 })).toBe("/compact");
  expect(["ArrowUp", "ArrowUp", "ArrowUp"].map((key) => press(key))).toEqual(["two\nlines", "first", null]);
  expect(["ArrowDown", "ArrowDown", "ArrowDown", "ArrowDown"].map((key) => press(key))).toEqual([
    "two\nlines", "/compact", "draft", null,
  ]);
});

it("leaves the arrows to the field inside a text, and to one that was changed", () => {
  const recall = { index: 1, draft: "" };
  expect(recallStep(prompts, recall, "two\nlines", "ArrowUp", { selectionStart: 5, selectionEnd: 5 })).toBeNull();
  expect(recallStep(prompts, recall, "two\nlines", "ArrowUp", { selectionStart: 0, selectionEnd: 9 })).toBeNull();
  expect(recallStep(prompts, recall, "changed", "ArrowDown", end("changed"))).toBeNull();
  expect(recallStep([], null, "", "ArrowUp", end(""))).toBeNull();
});

it("knows the draft behind an earlier prompt, unless that was changed", () => {
  const recall = { index: 0, draft: "mine" };
  expect(ownDraft(["old"], recall, "old")).toBe("mine");
  expect(ownDraft(["old"], recall, "old, changed")).toBe("old, changed");
  expect(ownDraft(["old"], null, "mine")).toBe("mine");
});

it("gives back a text that was cleared", () => {
  const all = withCleared(prompts, "long text");
  expect(recallStep(all, null, "", "ArrowUp", end(""))?.text).toBe("long text");
  expect(withCleared(prompts, "/compact")).toEqual(prompts);
  expect(withCleared(prompts, null)).toEqual(prompts);
});

it("knows a message that asks to go back", () => {
  expect(["/rewind", "/undo "].map(asksToGoBack)).toEqual([true, true]);
  expect(["/rewinds", "/undo the last edit", "see /rewind"].map(asksToGoBack)).toEqual([false, false, false]);
});
