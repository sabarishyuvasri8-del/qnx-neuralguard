import { useEffect, useState } from "react";
import type { TaskActivation } from "../types";
import { formatNsAsMs } from "../utils/format";

export function DeadlineGanttChart({
  activations,
  selectedId,
  onSelect,
}: {
  activations: TaskActivation[];
  selectedId: number | null;
  onSelect: (act: TaskActivation) => void;
}) {
  const [windowSize, setWindowSize] = useState<number>(24);
  const [offsetFromEnd, setOffsetFromEnd] = useState<number>(0);

  const validAll = activations.filter((a) => a.valid);

  useEffect(() => {
    setOffsetFromEnd(0);
  }, [activations.length, windowSize]);

  if (validAll.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-8 text-center text-xs text-[var(--ng-muted)]">
        No valid periodic or event-driven activations available to plot
      </div>
    );
  }

  const endIdx = Math.max(windowSize, validAll.length - offsetFromEnd);
  const startIdx = Math.max(0, endIdx - windowSize);
  const visibleActs = validAll.slice(startIdx, endIdx);
  const canGoOlder = startIdx > 0;
  const canGoNewer = offsetFromEnd > 0;

  const maxSpanNs = Math.max(
    ...visibleActs.map((a) => Math.max(a.relative_deadline_ns, a.response_time_ns ?? 0))
  );
  const scaleMax = maxSpanNs * 1.12;

  return (
    <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-medium text-[var(--ng-text)]">
            Release-aligned execution and deadline boundary
          </h3>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Showing activations {startIdx + 1}–{startIdx + visibleActs.length} of {validAll.length}. Click any row to inspect the timing proof.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="inline-flex rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-0.5" role="group" aria-label="Gantt window size">
            {[12, 24, 48].map((sz) => (
              <button
                key={sz}
                type="button"
                onClick={() => setWindowSize(sz)}
                className={`ng-transition rounded px-2 py-1 text-xs ${
                  windowSize === sz
                    ? "bg-[var(--ng-raised)] font-medium text-[var(--ng-text)]"
                    : "text-[var(--ng-muted)] hover:text-[var(--ng-text)]"
                }`}
              >
                {sz} rows
              </button>
            ))}
          </div>

          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              disabled={!canGoOlder}
              onClick={() => setOffsetFromEnd((v) => Math.min(validAll.length - windowSize, v + windowSize))}
              className="ng-transition rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-2.5 py-1 text-xs text-[var(--ng-text)] disabled:opacity-40"
            >
              Older
            </button>
            <button
              type="button"
              disabled={!canGoNewer}
              onClick={() => setOffsetFromEnd((v) => Math.max(0, v - windowSize))}
              className="ng-transition rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-2.5 py-1 text-xs text-[var(--ng-text)] disabled:opacity-40"
            >
              Newer
            </button>
            <button
              type="button"
              disabled={!canGoNewer}
              onClick={() => setOffsetFromEnd(0)}
              className="ng-transition rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-2.5 py-1 text-xs text-[var(--ng-text)] disabled:opacity-40"
            >
              Latest
            </button>
          </div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--ng-secondary)]">
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ng-warn)]" aria-hidden="true" />
          Scheduling latency
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ng-accent)]" aria-hidden="true" />
          Execution span
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ng-crit)]" aria-hidden="true" />
          Missed deadline
        </span>
      </div>

      <div className="mt-4 space-y-1">
        {visibleActs.map((act) => {
          const schedNs = act.scheduling_latency_ns ?? 0;
          const execNs = act.execution_duration_ns ?? 0;
          const schedPct = Math.min(100, (schedNs / scaleMax) * 100);
          const execPct = Math.min(100 - schedPct, (execNs / scaleMax) * 100);
          const dlPct = Math.min(100, (act.relative_deadline_ns / scaleMax) * 100);
          const isSelected = selectedId === act.id;
          const missed = act.deadline_met === false;

          return (
            <button
              key={act.id}
              type="button"
              onClick={() => onSelect(act)}
              className={`ng-transition grid h-8 w-full grid-cols-[136px_1fr_112px] items-center gap-3 rounded-lg px-2 text-left ${
                isSelected
                  ? "bg-[var(--ng-raised)] ring-1 ring-[var(--ng-hairline-strong)]"
                  : "hover:bg-[var(--ng-raised)]"
              }`}
            >
              <span className="mono truncate text-xs text-[var(--ng-secondary)]">
                #{act.activation_id} {act.task_name}
              </span>

              <div className="relative h-4 w-full rounded bg-[var(--ng-bg)]">
                <div
                  className="absolute top-1 bottom-1 rounded-l-xs bg-[var(--ng-warn)]"
                  style={{ left: "0%", width: `${Math.max(schedPct, 0.6)}%` }}
                />
                <div
                  className={`absolute top-1 bottom-1 rounded-r-xs ${
                    missed
                      ? "bg-[var(--ng-crit)]"
                      : act.execution_overrun
                        ? "bg-[var(--ng-warn)]"
                        : "bg-[var(--ng-accent)]"
                  }`}
                  style={{
                    left: `${schedPct}%`,
                    width: `${Math.max(execPct, 0.8)}%`,
                  }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 border-l-2 border-dashed border-[var(--ng-crit)]"
                  style={{ left: `${dlPct}%` }}
                  aria-hidden="true"
                />
              </div>

              <span
                className={`mono text-right text-xs ${
                  missed ? "font-medium text-[var(--ng-crit)]" : "text-[var(--ng-secondary)]"
                }`}
              >
                {formatNsAsMs(act.response_time_ns, 2)} {missed ? "Miss" : "Met"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
