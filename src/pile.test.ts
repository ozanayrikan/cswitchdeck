import { expect, it } from "vitest";
import { createPile, land } from "./pile";

it("spreads snow that keeps landing on one spot", () => {
  const pile = createPile(400);
  for (let i = 0; i < 60; i++) land(pile, 50, 0.5);
  expect(pile.filter((height) => height > 0).length).toBeGreaterThan(5);
  for (let i = 1; i < pile.length; i++) {
    expect(Math.abs((pile[i] ?? 0) - (pile[i - 1] ?? 0))).toBeLessThan(2);
  }
});

it("stops growing and stays clear of the corners", () => {
  const pile = createPile(400);
  for (let i = 0; i < 20_000; i++) land(pile, i % pile.length, 0.5);
  expect(Math.max(...pile)).toBe(16);
  expect(pile[0]).toBe(0);
  expect(pile.at(-1)).toBe(0);
});
