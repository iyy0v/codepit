// oxlint-disable react/no-array-index-key -- points have no identity but their place
import type { DatabaseResultColumn } from "@codepit/contracts/codepitDatabase";
import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { observeResize } from "../../lib/observeResize";
import { Choice } from "./DatabaseParts";
import type { GridRow } from "./DataGrid";

/** Picked to stay apart for colorblind readers, in this order. */
const SERIES = [
  "[--series:#257de0] dark:[--series:#338ced]",
  "[--series:#f47230] dark:[--series:#e76624]",
  "[--series:#00b894] dark:[--series:#00a888]",
  "[--series:#f2a600] dark:[--series:#d28e05]",
];
const MAX_POINTS = { bar: 60, line: 1_000 };
const PAD = { top: 16, right: 16, bottom: 40, left: 60 };

const numeric = (value: string | null | undefined) =>
  value === null || value === undefined || value === "" ? null : Number(value);
const isNumeric = (rows: ReadonlyArray<GridRow>, at: number) => {
  const values = rows.slice(0, 50).flatMap((row) => row[at] ?? []);
  return (
    values.length > 0 && values.every((value) => value !== "" && Number.isFinite(Number(value)))
  );
};
const compact = (value: number) =>
  new Intl.NumberFormat("en", {
    notation: Math.abs(value) >= 10_000 ? "compact" : "standard",
    maximumFractionDigits: 2,
  }).format(value);

/** Round steps that cover the values, always with zero in view. */
function axisTicks(values: ReadonlyArray<number>): ReadonlyArray<number> {
  const low = values.reduce((least, value) => Math.min(least, value), 0);
  const high = values.reduce((most, value) => Math.max(most, value), 0);
  const rough = (high - low || 1) / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((each) => each * power >= rough)! * power;
  const first = Math.floor(low / step);
  const last = Math.max(first + 1, Math.ceil(high / step));
  return Array.from({ length: last - first + 1 }, (_, at) => (first + at) * step);
}

export function ResultChart(props: {
  readonly columns: ReadonlyArray<DatabaseResultColumn>;
  readonly rows: ReadonlyArray<GridRow>;
}) {
  const { columns, rows } = props;
  const numbers = columns.flatMap((_, at) => (isNumeric(rows, at) ? [at] : []));
  const label = columns.findIndex((_, at) => !numbers.includes(at));
  const [across, setAcross] = useState(label === -1 ? 0 : label);
  const [picked, setPicked] = useState<ReadonlyArray<number>>(() =>
    numbers.filter((at) => at !== (label === -1 ? 0 : label)).slice(0, 1),
  );
  const [form, setForm] = useState<"bar" | "line">(() =>
    /date|time/.test(columns[label]?.type ?? "") ? "line" : "bar",
  );
  const [hovered, setHovered] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 640, height: 320 });
  // oxlint-disable-next-line codepit/no-unreasoned-state-sync -- only the browser knows the size
  useLayoutEffect(() => {
    if (box.current === null) return;
    return observeResize(box.current, ([entry]) => {
      const { width, height } = entry!.contentRect;
      setSize({ width: Math.max(240, width), height: Math.max(160, height) });
    });
  }, []);

  if (numbers.length === 0) {
    return (
      <p className="m-auto text-sm text-muted-foreground">
        A chart needs a column with numbers. This result has none.
      </p>
    );
  }

  const shown = rows.slice(0, MAX_POINTS[form]);
  const series = picked.map((at) => shown.map((row) => numeric(row[at])));
  const ticks = axisTicks(series.flat().filter((value) => value !== null));
  const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const plot = {
    width: size.width - PAD.left - PAD.right,
    height: size.height - PAD.top - PAD.bottom,
  };
  const y = (value: number) => PAD.top + plot.height * (1 - (value - low) / (high - low));
  const band = plot.width / Math.max(1, shown.length);
  const x = (at: number) => PAD.left + band * (at + 0.5);
  const thickness = Math.min(24, Math.max(1, (band * 0.75) / Math.max(1, picked.length) - 2));
  const every = Math.max(1, Math.ceil(shown.length / Math.max(1, Math.floor(plot.width / 90))));
  const names = shown.map((row) => row[across] ?? "null");

  const bar = (value: number, center: number) => {
    const zero = y(0);
    const end = y(value);
    const left = center - thickness / 2;
    const radius = Math.min(4, thickness / 2, Math.abs(end - zero));
    const inward = value >= 0 ? radius : -radius;
    return `M${left},${zero}V${end + inward}Q${left},${end} ${left + radius},${end}H${left + thickness - radius}Q${left + thickness},${end} ${left + thickness},${end + inward}V${zero}Z`;
  };
  const line = (values: ReadonlyArray<number | null>) => {
    let open = false;
    return values
      .map((value, at) => {
        if (value === null) {
          open = false;
          return "";
        }
        const point = `${open ? "L" : "M"}${x(at)},${y(value)}`;
        open = true;
        return point;
      })
      .join("");
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3">
      <div className="flex flex-wrap items-center gap-3">
        <ToggleGroup
          aria-label="Kind of chart"
          value={[form]}
          onValueChange={([next]) => next && setForm(next as "bar" | "line")}
        >
          <Toggle value="bar">Bars</Toggle>
          <Toggle value="line">Lines</Toggle>
        </ToggleGroup>
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          Across
          <Choice
            label="Across"
            value={String(across)}
            options={columns.map(({ name }, at) => ({ value: String(at), label: name }))}
            onPick={(value) => setAcross(Number(value))}
          />
        </span>
        <ToggleGroup
          multiple
          aria-label="Values"
          value={picked.map(String)}
          onValueChange={(next) => {
            const kept = next.map(Number).slice(-SERIES.length);
            if (kept.length > 0) setPicked(kept);
          }}
        >
          {numbers.slice(0, 12).map((at) => (
            <Toggle key={at} value={String(at)}>
              {columns[at]!.name}
            </Toggle>
          ))}
        </ToggleGroup>
        {rows.length > shown.length ? (
          <span className="text-xs text-muted-foreground">
            First {shown.length} of {rows.length} rows
          </span>
        ) : null}
      </div>
      {picked.length > 1 ? (
        <ul className="flex flex-wrap gap-3 text-xs text-muted-foreground">
          {picked.map((at, index) => (
            <li key={at} className={`flex items-center gap-1.5 ${SERIES[index]}`}>
              <span className="size-2.5 rounded-sm bg-(--series)" />
              {columns[at]!.name}
            </li>
          ))}
        </ul>
      ) : null}
      <div ref={box} className="relative min-h-40 flex-1">
        <svg
          role="img"
          aria-label={`${picked.map((at) => columns[at]!.name).join(", ")} by ${columns[across]!.name}`}
          width={size.width}
          height={size.height}
          className="absolute inset-0 text-2xs"
          onPointerMove={(event) => {
            const left = event.clientX - event.currentTarget.getBoundingClientRect().left;
            const at = Math.floor((left - PAD.left) / band);
            setHovered(at >= 0 && at < shown.length ? at : null);
          }}
          onPointerLeave={() => setHovered(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={PAD.left}
                x2={size.width - PAD.right}
                y1={y(tick)}
                y2={y(tick)}
                className={tick === 0 ? "stroke-muted-foreground/60" : "stroke-border"}
              />
              <text
                x={PAD.left - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground tabular-nums"
              >
                {compact(tick)}
              </text>
            </g>
          ))}
          {names.map((name, at) =>
            at % every === 0 ? (
              <text
                key={at}
                x={x(at)}
                y={size.height - PAD.bottom + 18}
                textAnchor="middle"
                className="fill-muted-foreground"
              >
                {name.length > 13 ? `${name.slice(0, 12)}…` : name}
              </text>
            ) : null,
          )}
          {hovered === null ? null : form === "line" ? (
            <line
              x1={x(hovered)}
              x2={x(hovered)}
              y1={PAD.top}
              y2={size.height - PAD.bottom}
              className="stroke-muted-foreground"
            />
          ) : (
            <rect
              x={x(hovered) - band / 2}
              y={PAD.top}
              width={band}
              height={plot.height}
              className="fill-accent/50"
            />
          )}
          {series.map((values, index) => (
            <g key={picked[index]} className={SERIES[index]}>
              {form === "line" ? (
                <path
                  d={line(values)}
                  fill="none"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  className="stroke-(--series)"
                />
              ) : (
                values.map((value, at) =>
                  value === null ? null : (
                    <path
                      key={at}
                      d={bar(value, x(at) + (index - (picked.length - 1) / 2) * (thickness + 2))}
                      className="fill-(--series)"
                    />
                  ),
                )
              )}
              {form === "line" && hovered !== null && typeof values[hovered] === "number" ? (
                <circle
                  cx={x(hovered)}
                  cy={y(values[hovered])}
                  r={5}
                  strokeWidth={2}
                  className="fill-(--series) stroke-background"
                />
              ) : null}
            </g>
          ))}
        </svg>
        {hovered === null ? null : (
          <div
            className="pointer-events-none absolute top-2 left-(--tip) z-10 max-w-64 -translate-x-1/2 rounded-md border border-border bg-popover px-2 py-1.5 text-xs shadow-md"
            style={
              {
                "--tip": `${Math.min(size.width - 90, Math.max(90, x(hovered)))}px`,
              } as CSSProperties
            }
          >
            <p className="truncate text-muted-foreground">{names[hovered]}</p>
            {picked.map((at, index) => (
              <p key={at} className={`flex items-center gap-1.5 ${SERIES[index]}`}>
                <span className="h-0.5 w-3 bg-(--series)" />
                <span className="font-medium tabular-nums">{shown[hovered]?.[at] ?? "null"}</span>
                <span className="truncate text-muted-foreground">{columns[at]!.name}</span>
              </p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
