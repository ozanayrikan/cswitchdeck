/** Numbers to draw, from a table in an answer or from the chart tool of older chats. */

import { locale } from "./i18n";
import type { Json } from "./conversation";

export type Series = { name: string; values: (number | null)[] };
export type ChartData = {
  title: string;
  type: "bar" | "line" | "area";
  unit: string;
  labels: string[];
  series: Series[];
};

/** Above this, colours can no longer be told apart. */
export const MAX_SERIES = 8;
const TYPES = ["bar", "line", "area"] as const;

/** Fails with what is wrong, in words for the agent. */
export function readChart(input: Json): ChartData {
  const type = TYPES.find((type) => type === input.type);
  if (!type) throw new Error("type must be bar, line or area.");
  if (!Array.isArray(input.labels) || input.labels.length === 0) {
    throw new Error("labels must be a list with at least one entry.");
  }
  const labels = input.labels.map(String);
  if (!Array.isArray(input.series) || input.series.length === 0) {
    throw new Error("series must be a list with at least one entry.");
  }
  if (input.series.length > MAX_SERIES) {
    throw new Error(`At most ${MAX_SERIES} series; put the smallest together as one.`);
  }
  const series = (input.series as Json[]).map(({ name, values }) => {
    if (!Array.isArray(values) || values.length !== labels.length) {
      throw new Error(`Series "${String(name)}" needs one value for each label.`);
    }
    return {
      name: String(name),
      values: values.map((value) => {
        if (value === null) return null;
        if (typeof value !== "number" || !Number.isFinite(value)) {
          throw new Error(`Series "${String(name)}" has a value that is no number.`);
        }
        return value;
      }),
    };
  });
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  return { title: text(input.title), type, unit: text(input.unit), labels, series };
}

/** Round steps that cover all values; lengths such as those of bars begin at zero. */
export function ticks(values: number[], fromZero: boolean): number[] {
  let low = Math.min(...values, ...(fromZero ? [0] : []));
  let high = Math.max(...values, ...(fromZero ? [0] : []));
  if (!Number.isFinite(low)) return [0, 1];
  if (low === high) [low, high] = [low - 1, high + 1];
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 5, 10].find((times) => times * power >= rough) ?? 10) * power;
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  // Multiplied, as adding up would leave 0.30000000000000004.
  return Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
}

const seconds = (hours: string, minutes: string, rest = "0") =>
  Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);

/** Dates and times of day in the usual forms, as something to sort by. */
function cellTime(cell: string): number | null {
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(cell);
  if (time) return seconds(time[1] ?? "", time[2] ?? "", time[3]);
  const clock = String.raw`(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?.*)?$`;
  const iso = new RegExp(String.raw`^(\d{4})-(\d{2})-(\d{2})${clock}`).exec(cell);
  const local = new RegExp(String.raw`^(\d{1,2})[./](\d{1,2})[./](\d{4})${clock}`).exec(cell);
  const found = iso ?? local;
  if (!found) return null;
  const [year, month, day] = iso ? [found[1], found[2], found[3]] : [found[3], found[2], found[1]];
  const date = Date.UTC(Number(year), Number(month) - 1, Number(day)) / 1000;
  return date + (found[4] ? seconds(found[4], found[5] ?? "", found[6]) : 0);
}

/** What a cell counts for when a table is sorted; null for text. */
export function cellNumber(cell: string): number | null {
  const time = cellTime(cell.trim());
  if (time !== null) return time;
  const found = /^[^\p{L}\d-]*([-−]?\d[\d.,\s]*)/u.exec(cell.trim())?.[1];
  if (!found) return null;
  const digits = found.replace(/\s/g, "").replace("−", "-").replace(/[.,]$/, "");
  const at = Math.max(digits.lastIndexOf("."), digits.lastIndexOf(","));
  const separators = digits.match(/[.,]/g)?.length ?? 0;
  const mixed = digits.includes(".") && digits.includes(",");
  // "1.234" and "1.234.567" are whole numbers; "1.5" and "1.234,5" are not.
  const whole = at < 0 || (!mixed && (separators > 1 || /^-?[1-9]\d{0,2}[.,]\d{3}$/.test(digits)));
  const plain = (part: string) => part.replace(/[.,]/g, "");
  return Number(whole ? plain(digits) : `${plain(digits.slice(0, at))}.${digits.slice(at + 1)}`);
}

export function sortRows(
  rows: string[][],
  column: number,
  down: boolean,
  numberOf = cellNumber,
): string[][] {
  const compare = (a: string[], b: string[]) => {
    const [x, y] = [a[column] ?? "", b[column] ?? ""];
    const [m, n] = [numberOf(x), numberOf(y)];
    if (m !== null && n !== null) return m - n;
    if (m !== null || n !== null) return m === null ? 1 : -1;
    return x.localeCompare(y, locale());
  };
  return rows.toSorted((a, b) => (down ? compare(b, a) : compare(a, b)));
}

const EMPTY = /^(?:[-–—]|n\/?a|yok)?$/i;
const AMOUNT = /^([$€£₺¥%]?)\s*([-−+]?\d(?:[\d.,\s]*\d)?)\s*([\p{L}%°/²³]{0,8})$/u;
const TOTAL = /^(?:toplam|genel|total|sum|all|ortalama|average|avg|mean)\b/i;
const TIMES = /^(?:\d{4}(?:-\d{2}){0,2}|\d{1,2}:\d{2}(?::\d{2})?|\d{1,2}[./]\d{1,2}[./]\d{4})$/;
const MIN_ROWS = 3;
const MAX_ROWS = 60;

type Column = { values: (number | null)[]; unit: string };

/** A number with this decimal sign; null for one that is not written so, a date or a version. */
function readNumber(text: string, decimal: "." | ","): number | null {
  const group = decimal === "." ? "," : String.raw`\.`;
  const form = new RegExp(String.raw`^[-−+]?(?:\d+|[1-9]\d{0,2}(?:${group}\d{3})+|[1-9]\d{0,2}(?:\s\d{3})+)(?:[${decimal}]\d+)?$`);
  if (!form.test(text)) return null;
  const digits = text.replace("−", "-").replace(/\s/g, "");
  return Number(digits.replaceAll(decimal === "." ? "," : ".", "").replace(decimal, "."));
}

/** All in the same way of writing; null when they are no numbers or could be read in two ways. */
function readNumbers(texts: string[]): number[] | null {
  const [dot, comma] = ([".", ","] as const).map((decimal) => {
    const numbers = texts.map((text) => readNumber(text, decimal));
    return numbers.every((number) => number !== null) ? numbers : null;
  });
  if (!dot || !comma) return dot ?? comma ?? null;
  // "1.234" is a thousand or a bit more than one, whatever stands beside it.
  return dot.every((number, i) => number === comma[i]) ? dot : null;
}

/** A column of amounts in one unit; null for anything else. */
function readColumn(cells: string[]): Column | null {
  const found = cells.map((cell) => (EMPTY.test(cell) ? null : AMOUNT.exec(cell)));
  if (found.some((match, i) => !match && !EMPTY.test(cells[i] ?? ""))) return null;
  const amounts = found.filter((match) => match !== null);
  if (amounts.length < 2) return null;
  const numbers = readNumbers(amounts.map(([, , digits = ""]) => digits));
  if (!numbers) return null;
  // Both, as in "$1.2M"; zero has no need of a unit.
  const units = new Set(amounts.flatMap(([, before = "", , after = ""], i) => numbers[i] === 0 ? [] : before + after));
  if (units.size > 1) return null;
  const unit = [...units][0] ?? "";
  // Years and running numbers are names, not amounts.
  const isName =
    unit === "" &&
    (numbers.every((number) => Number.isInteger(number) && number >= 1900 && number <= 2100) ||
      numbers.every((number, i) => number === i + 1));
  if (isName) return null;
  const rest = numbers.values();
  return { values: found.map((match) => (match ? (rest.next().value ?? null) : null)), unit };
}

/**
 * The chart of a table that holds amounts. `plain` tells that all of the table
 * is in it, so that the chart can stand in its place.
 */
export function chartOfTable(head: string[], rows: string[][]): { data: ChartData; plain: boolean } | null {
  if (rows.length < MIN_ROWS || rows.length > MAX_ROWS) return null;
  const columns = head.map((_, i) => readColumn(rows.map((row) => row[i]?.trim() ?? "")));
  const named = columns.findIndex((column) => column === null);
  if (named < 0) return null;
  const labels = rows.map((row) => row[named] ?? "");
  const amounts = columns.flatMap((column, i) => {
    if (!column) return [];
    const [, name = "", unit = ""] = /^(.*?)\s*(?:\(([^)]{1,8})\))?$/.exec(head[i] ?? "") ?? [];
    return [{ ...column, name, unit: column.unit || unit }];
  });
  const unit = amounts[0]?.unit ?? "";
  // Amounts of different kinds share no axis.
  const same = amounts.filter((column) => column.unit === unit).slice(0, MAX_SERIES);
  if (same.length === 0) return null;
  const plain =
    named === 0 &&
    same.length === head.length - 1 &&
    // Without a unit nothing says that several columns can be compared.
    (same.length === 1 || unit !== "") &&
    !labels.some((label) => TOTAL.test(label));
  return {
    plain,
    data: {
      title: same.length === 1 ? (same[0]?.name ?? "") : "",
      type: labels.every((label) => TIMES.test(label.trim())) ? "line" : "bar",
      unit,
      labels,
      series: same.map(({ name, values }) => ({ name, values })),
    },
  };
}
