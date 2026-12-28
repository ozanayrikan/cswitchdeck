/** What the agent's chart tool takes, checked and laid out. */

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
