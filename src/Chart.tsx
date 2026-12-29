import { explain, locale, t } from "./i18n";
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cellNumber, readChart, ticks, type ChartData } from "./chartData";
import type { Json } from "./conversation";
import { compactNumber } from "./model";
import { SortableTable } from "./SortableTable";

const HEIGHT = 220;
const TOP = 8;
const BOTTOM = 24;
const BAR = 24;
const GAP = 2;

const amount = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 3 });
/** The first column has the labels, the others plain numbers. */
const tableNumber = (text: string, column: number) => {
  if (column === 0) return cellNumber(text);
  return text ? Number(text) : null;
};
const color = (index: number) => `var(--series-${index + 1})`;

/** A chart of the tool that agents had before tables were drawn; stored chats still have them. */
export function Chart({ input }: { input: Json }) {
  const data = useMemo(() => {
    try {
      return readChart(input);
    } catch (reason) {
      return explain(reason);
    }
  }, [input]);
  if (typeof data === "string") return <p className="note error">{t("Grafik çizilemedi: {0}", data)}</p>;
  const { labels, series } = data;
  return (
    <ChartFigure
      data={data}
      table={
        <SortableTable
          head={["", ...series.map(({ name }) => name)]}
          cell={(text, column) => (column && text ? amount(Number(text)) : text)}
          numberOf={tableNumber}
          rows={labels.map((label, i) => [
            label,
            ...series.map(({ values }) => String(values[i] ?? "")),
          ])}
        />
      }
    />
  );
}

type FigureProps = {
  data: ChartData;
  table: ReactNode;
  /** Shows the table until the user asks for the chart. */
  tableFirst?: boolean;
};

/** The pointer reads values off the chart, the table has them all. */
export function ChartFigure({ data, table, tableFirst = false }: FigureProps) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const asTable = chosen ?? tableFirst;
  const [off, setOff] = useState<number[]>([]);
  const { title, unit, series } = data;
  return (
    <figure className={asTable ? "chart as-table" : "chart"}>
      <figcaption>
        <strong>{title}</strong>
        {unit && !asTable && <small>{unit}</small>}
        <button type="button" onClick={() => setChosen(!asTable)}>
          {asTable ? t("Grafik") : t("Tablo")}
        </button>
      </figcaption>
      {asTable ? table : <Plot data={data} off={off} />}
      {!asTable && series.length > 1 && (
        <div className="chart-legend">
          {series.map(({ name }, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={!off.includes(i)}
              title={off.includes(i) ? t("Göster") : t("Gizle")}
              onClick={() => {
                const next = off.includes(i) ? off.filter((other) => other !== i) : [...off, i];
                // An empty chart helps nobody.
                if (next.length < series.length) setOff(next);
              }}
            >
              <i style={{ background: color(i) }} />
              {name}
            </button>
          ))}
        </div>
      )}
    </figure>
  );
}

function Plot({ data, off }: { data: ChartData; off: number[] }) {
  const { type, unit, labels, title } = data;
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  // Measured before it is painted, or it would first show without its plot.
  useLayoutEffect(() => {
    if (!frame.current) return;
    setWidth(frame.current.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  // A series keeps its colour when others are hidden.
  const series = data.series
    .map((one, index) => ({ ...one, index }))
    .filter(({ index }) => !off.includes(index));
  const values = series.flatMap(({ values }) => values.filter((value) => value !== null));
  const steps = ticks(values, type !== "line");
  const low = steps[0] ?? 0;
  const high = steps.at(-1) ?? 1;
  const large = Math.max(...steps.map(Math.abs)) >= 10_000;
  const written = steps.map((step) => (large ? compactNumber(step) : amount(step)));
  const left = Math.max(...written.map((text) => text.length)) * 7 + 10;
  const band = Math.max(0, width - left - 4) / labels.length;
  const y = (value: number) =>
    TOP + ((high - value) / (high - low)) * (HEIGHT - TOP - BOTTOM);
  const x = (i: number) => left + band * (i + 0.5);
  const base = y(Math.min(Math.max(0, low), high));
  const longest = Math.max(...labels.map((label) => Math.min(label.length, 14)));
  const every = Math.max(1, Math.ceil((longest * 6.5 + 10) / Math.max(band, 1)));
  const bar = Math.min(BAR, Math.max(1, (band * 0.76) / series.length - GAP));

  const barPath = (value: number, i: number, nth: number) => {
    const from = x(i) - (series.length * (bar + GAP) - GAP) / 2 + nth * (bar + GAP);
    const end = y(value);
    const up = end <= base;
    const round = Math.min(4, bar / 2, Math.abs(base - end));
    const inner = up ? end + round : end - round;
    return `M${from},${base}V${inner}Q${from},${end} ${from + round},${end}H${from + bar - round}Q${from + bar},${end} ${from + bar},${inner}V${base}Z`;
  };
  /** Stretches without a missing value. */
  const stretches = (values: (number | null)[]) => {
    const found: number[][] = [[]];
    values.forEach((value, i) => (value === null ? found.push([]) : found.at(-1)?.push(i)));
    return found.filter((stretch) => stretch.length > 0);
  };
  const line = (values: (number | null)[], stretch: number[]) =>
    stretch.map((i, n) => `${n ? "L" : "M"}${x(i)},${y(values[i] ?? 0)}`).join("");

  const move = (step: number) =>
    setAt((now) => Math.max(0, Math.min(labels.length - 1, (now ?? (step > 0 ? -1 : labels.length)) + step)));
  return (
    <div
      ref={frame}
      className="plot"
      tabIndex={0}
      role="img"
      aria-label={t("{0}: {1} nokta, {2} seri. Değerler için ok tuşları ya da tablo.", title || t("Grafik"), labels.length, series.length)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        move(event.key === "ArrowRight" ? 1 : -1);
      }}
      onBlur={() => setAt(null)}
      onPointerLeave={() => setAt(null)}
      onPointerMove={({ clientX, currentTarget }) => {
        const inside = clientX - currentTarget.getBoundingClientRect().left - left;
        const i = Math.floor(inside / band);
        setAt(i >= 0 && i < labels.length ? i : null);
      }}
    >
      {width > 0 && (
        <svg width={width} height={HEIGHT} aria-hidden>
          {steps.map((step, i) => (
            <g key={step}>
              <line x1={left} x2={width} y1={y(step)} y2={y(step)} className="grid" />
              <text x={left - 8} y={y(step) + 4} textAnchor="end">
                {written[i]}
              </text>
            </g>
          ))}
          {at !== null &&
            (type === "bar" ? (
              <rect x={x(at) - band / 2} y={TOP} width={band} height={HEIGHT - TOP - BOTTOM} className="band" />
            ) : (
              <line x1={x(at)} x2={x(at)} y1={TOP} y2={HEIGHT - BOTTOM} className="cross" />
            ))}
          {labels.map(
            (label, i) =>
              i % every === 0 && (
                <text key={i} x={x(i)} y={HEIGHT - 6} textAnchor="middle">
                  {label.length > 14 ? `${label.slice(0, 13)}…` : label}
                </text>
              ),
          )}
          {series.map(({ values, index }, nth) =>
            type === "bar"
              ? values.map(
                  (value, i) =>
                    value !== null && (
                      <path key={`${index}-${i}`} d={barPath(value, i, nth)} fill={color(index)} />
                    ),
                )
              : stretches(values).map((stretch) => (
                  <g key={`${index}-${stretch[0]}`}>
                    {type === "area" && (
                      <path
                        d={`${line(values, stretch)}L${x(stretch.at(-1) ?? 0)},${base}L${x(stretch[0] ?? 0)},${base}Z`}
                        fill={color(index)}
                        opacity={0.1}
                      />
                    )}
                    <path d={line(values, stretch)} className="series" stroke={color(index)} />
                    {stretch.length === 1 && (
                      <circle cx={x(stretch[0] ?? 0)} cy={y(values[stretch[0] ?? 0] ?? 0)} r={4} fill={color(index)} />
                    )}
                  </g>
                )),
          )}
          {at !== null &&
            type !== "bar" &&
            series.map(({ values, index }) => {
              const value = values[at];
              return (
                value != null && (
                  <circle key={index} cx={x(at)} cy={y(value)} r={4} fill={color(index)} className="point" />
                )
              );
            })}
        </svg>
      )}
      {at !== null && (
        <div
          className="chart-tip"
          style={x(at) > width / 2 ? { right: width - x(at) + 12 } : { left: x(at) + 12 }}
        >
          <small>{labels[at]}</small>
          {series.map(({ name, values, index }) => (
            <div key={index}>
              <i style={{ background: color(index) }} />
              <span>{data.series.length > 1 ? name : ""}</span>
              <strong>
                {values[at] == null ? "yok" : `${amount(values[at])}${unit && ` ${unit}`}`}
              </strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
