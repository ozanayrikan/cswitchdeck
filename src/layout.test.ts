import { expect, it } from "vitest";
import { borderOffset, createLayout, fitCards, moveBorder, shrink, swap } from "./layout";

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

it("shrinks to the smallest usual layout that holds the cards", () => {
  const size = (columns: number, rows: number, cards: number) => {
    const next = shrink(createLayout(columns, rows), cards);
    return next && [next.columns.length, next.rows.length];
  };
  expect(size(3, 1, 2)).toEqual([2, 1]);
  expect(size(2, 1, 1)).toBeNull();
  expect(size(2, 2, 3)).toEqual([3, 1]);
  expect(size(3, 2, 4)).toEqual([2, 2]);
  expect(size(3, 3, 6)).toEqual([3, 2]);
  // Rows were added for more cards than the largest has.
  expect(size(3, 4, 10)).toEqual([3, 4]);
  // One that still fits keeps the sizes the user gave it.
  const own = { columns: [0.2, 0.4, 0.4], rows: [0.5, 0.5] };
  expect(shrink(own, 5)).toBe(own);
});
