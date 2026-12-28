import { expect, it } from "vitest";
import { borderOffset, createLayout, fitCards, moveBorder, swap } from "./layout";

it("resizes only the two tracks beside the border", () => {
  const [a, b, c] = moveBorder([0.25, 0.25, 0.5], 0, 0.1);
  expect(a).toBeCloseTo(0.35);
  expect(b).toBeCloseTo(0.15);
  expect(c).toBe(0.5);
});

it("keeps a minimum size on both sides", () => {
  expect(moveBorder([0.5, 0.5], 0, 5)[1]).toBeCloseTo(0.12);
  expect(moveBorder([0.5, 0.5], 0, -5)[0]).toBeCloseTo(0.12);
});

it("adds rows only when the cards do not fit", () => {
  const layout = createLayout(3, 1);
  expect(fitCards(layout, 3)).toBe(layout);
  expect(fitCards(layout, 7).rows).toHaveLength(3);
});

it("places a border in the middle of its gap", () => {
  expect(borderOffset([0.5, 0.5], 0, 10)).toBe("calc((100% - 10px) * 0.5 + 5px)");
});

it("swaps two cards and ignores unknown positions", () => {
  expect(swap(["a", "b", "c"], 0, 2)).toEqual(["c", "b", "a"]);
  expect(swap(["a"], 0, 3)).toEqual(["a"]);
});
