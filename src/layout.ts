import { tr } from "./i18n";

/** Board layouts. Track sizes are fractions that add up to 1. */
export type Layout = { columns: number[]; rows: number[] };

export const PRESETS = [
  { label: tr("2'li"), columns: 2, rows: 1 },
  { label: tr("3'lü"), columns: 3, rows: 1 },
  { label: tr("4'lü"), columns: 2, rows: 2 },
  { label: tr("6'lı"), columns: 3, rows: 2 },
  { label: "3×3", columns: 3, rows: 3 },
] as const;

const MIN_TRACK = 0.12;

const even = (count: number) => Array.from({ length: count }, () => 1 / count);

export const createLayout = (columns: number, rows: number): Layout => ({
  columns: even(columns),
  rows: even(rows),
});

/** Adds rows until every card has a slot. */
export function fitCards(layout: Layout, cards: number): Layout {
  const rows = Math.ceil(cards / layout.columns.length);
  return rows > layout.rows.length ? { ...layout, rows: even(rows) } : layout;
}

/**
 * The smallest of the usual layouts for the cards that are left; null for one
 * card, which needs no board. A layout that is no larger stays as it is.
 */
export function shrink(layout: Layout, cards: number): Layout | null {
  if (cards <= 1) return null;
  const fitting = PRESETS.find(({ columns, rows }) => columns * rows >= cards);
  if (!fitting || fitting.columns * fitting.rows >= layout.columns.length * layout.rows.length) {
    return layout;
  }
  return createLayout(fitting.columns, fitting.rows);
}

/** Moves the border after track `index`; only its two neighbours change size. */
export function moveBorder(tracks: number[], index: number, delta: number): number[] {
  const before = tracks[index];
  const after = tracks[index + 1];
  if (before === undefined || after === undefined) return tracks;
  const minimum = Math.min(MIN_TRACK, before, after);
  const moved = Math.min(Math.max(delta, minimum - before), after - minimum);
  return tracks.map((size, i) =>
    i === index ? before + moved : i === index + 1 ? after - moved : size,
  );
}

/** CSS position of the middle of the gap after track `index`. */
export function borderOffset(tracks: number[], index: number, gap: number): string {
  const share = tracks.slice(0, index + 1).reduce((sum, size) => sum + size, 0);
  return `calc((100% - ${(tracks.length - 1) * gap}px) * ${share} + ${(index + 0.5) * gap}px)`;
}

export function swap<T>(items: T[], from: number, to: number): T[] {
  const a = items[from];
  const b = items[to];
  if (a === undefined || b === undefined) return items;
  return items.map((item, i) => (i === from ? b : i === to ? a : item));
}
