import { t } from "./i18n";
import { useMemo, useState, type ReactNode } from "react";
import { sortRows } from "./chartData";

type Props = {
  head: string[];
  rows: string[][];
  /** How a cell is shown; as it is without this. `column` is null in the head. */
  cell?: (text: string, column: number | null) => ReactNode;
  /** For cells whose text is no way to write a number for people. */
  numberOf?: (text: string, column: number) => number | null;
};

/** A click on a column sorts by it, the next one turns it round, the third undoes it. */
export function SortableTable({ head, rows, cell = (text) => text, numberOf }: Props) {
  const [by, setBy] = useState<{ column: number; down: boolean } | null>(null);
  const sorted = useMemo(() => {
    if (!by) return rows;
    const { column, down } = by;
    return sortRows(rows, column, down, numberOf && ((text) => numberOf(text, column)));
  }, [rows, by, numberOf]);
  const next = (column: number) => {
    if (by?.column !== column) return { column, down: false };
    return by.down ? null : { column, down: true };
  };
  return (
    <div className="table">
      <table>
        <thead>
          <tr>
            {head.map((text, i) => {
              const order = by?.column === i ? (by.down ? "descending" : "ascending") : undefined;
              return (
                <th
                  key={i}
                  aria-sort={order}
                  tabIndex={0}
                  title={t("Sırala")}
                  onClick={() => setBy(next(i))}
                  onKeyDown={(event) => event.key === "Enter" && setBy(next(i))}
                >
                  {cell(text, null)}
                  {order && <span aria-hidden>{order === "ascending" ? " ↑" : " ↓"}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr key={i}>
              {row.map((text, j) => (
                <td key={j}>{cell(text, j)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
