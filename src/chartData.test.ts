import { expect, it } from "vitest";
import { cellNumber, readChart, sortRows, ticks } from "./chartData";

const chart = { type: "bar", labels: ["a", "b"], series: [{ name: "s", values: [1, null] }] };

it("takes a chart or says what is wrong with it", () => {
  expect(readChart(chart)).toMatchObject({ title: "", labels: ["a", "b"] });
  expect(() => readChart({ ...chart, type: "pie" })).toThrow("type");
  expect(() => readChart({ ...chart, series: [{ name: "s", values: [1] }] })).toThrow("each label");
  expect(() => readChart({ ...chart, series: [{ name: "s", values: [1, "2"] }] })).toThrow("no number");
});

it("puts round steps on the axis", () => {
  expect(ticks([3, 187], true)).toEqual([0, 50, 100, 150, 200]);
  expect(ticks([0.1, 0.3], true)).toEqual([0, 0.1, 0.2, 0.3]);
  expect(ticks([-5, 5], true)).toEqual([-5, 0, 5]);
  expect(ticks([98, 102], false)).toEqual([98, 99, 100, 101, 102]);
  expect(ticks([7, 7], false).length).toBeGreaterThan(1);
});

it("sorts tables by number where there are numbers", () => {
  expect(["1.234", "1.234,5", "%12", "0,5", "$48,210", "12 ms", "ad"].map(cellNumber)).toEqual([
    1234, 1234.5, 12, 0.5, 48210, 12, null,
  ]);
  expect(sortRows([["9"], ["10"], ["1.200"]], 0, true)).toEqual([["1.200"], ["10"], ["9"]]);
  for (const [early, late] of [
    ["2024-01-15", "2024-03-02"],
    ["15.03.2024", "01.04.2024"],
    ["12:30", "12:45"],
    ["2024-01-15 09:00", "2024-01-15 10:30"],
  ]) {
    expect(sortRows([[late ?? ""], [early ?? ""]], 0, false)).toEqual([[early], [late]]);
  }
  expect(sortRows([["-"], ["3"], ["1"]], 0, false)).toEqual([["1"], ["3"], ["-"]]);
  expect(sortRows([["şu"], ["ad"]], 0, false)).toEqual([["ad"], ["şu"]]);
});
