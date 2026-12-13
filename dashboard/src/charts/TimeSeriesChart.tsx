import { useState } from "react";

export interface SeriesPoint {
  xLabel: string;
  values: Record<string, number | null>;
}

export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
}

export function TimeSeriesChart({
  title,
  description,
  unit,
  points,
  series,
  threshold,
}: {
  title: string;
  description: string;
  unit: string;
  points: SeriesPoint[];
  series: SeriesSpec[];
  threshold?: { value: number; label: string; color?: string };
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <h3 className="text-sm font-medium text-[var(--ng-text)]">{title}</h3>
        <p className="mt-1 text-xs text-[var(--ng-secondary)]">{description}</p>
        <div className="mt-6 flex h-56 items-center justify-center rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] text-xs text-[var(--ng-muted)]">
          No telemetry samples available for this metric
        </div>
      </div>
    );
  }

  const width = 720;
  const height = 280;
  const pad = { top: 20, right: 20, bottom: 32, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  let maxVal = threshold ? threshold.value * 1.1 : 0;
  for (const pt of points) {
    for (const s of series) {
      const v = pt.values[s.key];
      if (v !== null && v !== undefined && v > maxVal) maxVal = v;
    }
  }
  if (maxVal <= 0) maxVal = 1;
  maxVal *= 1.1;

  const toX = (idx: number) =>
    points.length <= 1
      ? pad.left + plotW / 2
      : pad.left + (idx / (points.length - 1)) * plotW;
  const toY = (val: number) => pad.top + plotH - (val / maxVal) * plotH;

  const activePoint =
    hoverIdx !== null && points[hoverIdx] ? points[hoverIdx] : points[points.length - 1];

  return (
    <figure className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-[var(--ng-text)]">{title}</h3>
          <figcaption className="mt-1 text-xs text-[var(--ng-secondary)]">{description}</figcaption>
        </div>
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {series.map((s) => (
            <span key={s.key} className="inline-flex items-center gap-2 text-[var(--ng-secondary)]">
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: s.color }}
                aria-hidden="true"
              />
              <span>{s.label}</span>
              <span className="mono font-medium text-[var(--ng-text)]">
                {activePoint.values[s.key] !== null && activePoint.values[s.key] !== undefined
                  ? `${activePoint.values[s.key]!.toFixed(2)} ${unit}`
                  : "Unavailable"}
              </span>
            </span>
          ))}
        </div>
      </div>

      <div className="mt-4 overflow-x-auto">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-64 w-full min-w-[440px]"
          role="img"
          aria-label={`${title} (${unit})`}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
            const val = maxVal * frac;
            const y = toY(val);
            return (
              <g key={frac}>
                <line
                  x1={pad.left}
                  y1={y}
                  x2={width - pad.right}
                  y2={y}
                  stroke="var(--ng-grid-line)"
                  strokeDasharray="3 3"
                />
                <text
                  x={pad.left - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="mono fill-[var(--ng-muted)] text-[11px]"
                >
                  {val.toFixed(val >= 10 ? 1 : 2)}
                </text>
              </g>
            );
          })}

          {threshold && (
            <g>
              <line
                x1={pad.left}
                y1={toY(threshold.value)}
                x2={width - pad.right}
                y2={toY(threshold.value)}
                stroke={threshold.color ?? "var(--ng-crit)"}
                strokeWidth={1.5}
                strokeDasharray="5 4"
              />
              <text
                x={width - pad.right}
                y={toY(threshold.value) - 6}
                textAnchor="end"
                className="mono fill-[var(--ng-crit)] text-[11px]"
              >
                {threshold.label} ({threshold.value.toFixed(2)} {unit})
              </text>
            </g>
          )}

          {series.map((s) => {
            const dParts: string[] = [];
            points.forEach((pt, idx) => {
              const v = pt.values[s.key];
              if (v === null || v === undefined) return;
              const cmd = dParts.length === 0 ? "M" : "L";
              dParts.push(`${cmd} ${toX(idx).toFixed(1)} ${toY(v).toFixed(1)}`);
            });
            if (dParts.length === 0) return null;
            return (
              <path
                key={s.key}
                d={dParts.join(" ")}
                fill="none"
                stroke={s.color}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            );
          })}

          {hoverIdx !== null && points[hoverIdx] && (
            <line
              x1={toX(hoverIdx)}
              y1={pad.top}
              x2={toX(hoverIdx)}
              y2={height - pad.bottom}
              stroke="var(--ng-hairline-strong)"
              strokeWidth={1}
            />
          )}

          {points.map((pt, idx) => (
            <rect
              key={`${pt.xLabel}-${idx}`}
              x={toX(idx) - Math.max(4, plotW / Math.max(points.length, 1) / 2)}
              y={pad.top}
              width={Math.max(8, plotW / Math.max(points.length, 1))}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          ))}

          <text x={pad.left} y={height - 8} className="mono fill-[var(--ng-muted)] text-[11px]">
            {points[0].xLabel}
          </text>
          <text
            x={width - pad.right}
            y={height - 8}
            textAnchor="end"
            className="mono fill-[var(--ng-muted)] text-[11px]"
          >
            {activePoint.xLabel} ({unit})
          </text>
        </svg>
      </div>
    </figure>
  );
}
