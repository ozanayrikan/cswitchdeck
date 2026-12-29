import { expect, it } from "vitest";
import { cellNumber, chartOfTable, readChart, sortRows, ticks } from "./chartData";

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

it("draws a table of amounts, and stands in for it only when nothing is lost", () => {
  const table = (head: string, ...rows: string[]) =>
    chartOfTable(head.split("|"), rows.map((row) => row.split("|")));
  expect(table("Route|Before|After (ms)", "a|120 ms|80", "b|1200 ms|90", "c|-|70")).toMatchObject({
    plain: true,
    data: { type: "bar", unit: "ms", labels: ["a", "b", "c"], series: [{ name: "Before", values: [120, 1200, null] }, { name: "After" }] },
  });
  expect(table("Gün|Satış", "2026-01-01|%5", "2026-01-02|%7,5", "2026-01-03|%0")).toMatchObject({
    plain: true,
    data: { type: "line", unit: "%", title: "Satış", series: [{ values: [5, 7.5, 0] }] },
  });
  // Two kinds of amounts, a total, words beside the numbers.
  expect(table("a|Time|Size", "x|1 s|5 MB", "y|2 s|6 MB", "z|3 s|7 MB")).toMatchObject({ plain: false, data: { series: [{ name: "Time" }] } });
  expect(table("a|n", "x|1", "y|5", "Toplam|6")?.plain).toBe(false);
  expect(table("a|n|note", "x|1|good", "y|5|bad", "z|9|good")?.plain).toBe(false);
  expect(table("a|b", "x|yes", "y|no", "z|3")).toBeNull();
  expect(table("#|a|year", "1|x|2024", "2|y|2025", "3|z|2026")).toBeNull();
  expect(table("a|n", "x|1", "y|5")).toBeNull();
});

it("draws only numbers that can be read in one way", () => {
  const read = (...cells: string[]) =>
    chartOfTable(["a", "n"], cells.map((cell, i) => [`x${i}`, cell]))?.data.series[0]?.values;
  expect(read("1.234", "0.987", "2.5")).toEqual([1.234, 0.987, 2.5]);
  expect(read("999.123 ms", "1000.123 ms", "5.5 ms")).toEqual([999.123, 1000.123, 5.5]);
  expect(read("1,048,210", "1,000", "900")).toEqual([1048210, 1000, 900]);
  expect(read("1.234,5", "12 000", "−3")).toEqual([1234.5, 12000, -3]);
  expect(read("$1.2M", "$3M", "$0")).toEqual([1.2, 3, 0]);
  expect(read("1950 ms", "2000 ms", "2100 ms")).toEqual([1950, 2000, 2100]);
  for (const cells of [
    ["1,250 kg", "2,375 kg", "3,100 kg"],
    ["3.142", "2.718", "1.618"],
    ["98.765%", "99.123%", "100%"],
    ["48,210", "1,000", "900"],
    ["$1.2B", "$900M", "$500K"],
    ["01.02.2026", "03.02.2026", "05.02.2026"],
    ["19.1.0", "8.0.16", "5.1.2"],
    ["120 80 90", "1 2 3", "4 5 6"],
    ["12 dk 4 sn", "3 dk 1 sn", "2 dk"],
  ]) expect(read(...cells)).toBeUndefined();
  const days = ["01.02.2026", "02.02.2026", "03.02.2026"].map((day, i) => [day, `${i + 4}`]);
  expect(chartOfTable(["Gün", "Satış"], days)).toMatchObject({ plain: true, data: { type: "line" } });
});
