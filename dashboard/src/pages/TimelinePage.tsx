import { useState } from "react";
import type { TelemetryEventRecord } from "../types";
import { EmptyState, StatusBadge } from "../components/UiPrimitives";
import { formatMeasurement, formatMonotonicNs } from "../utils/format";
import {
  TIME_WINDOW_OPTIONS,
  filterByMonotonicWindow,
  type TimeWindowId,
} from "../utils/timeWindow";

export function TimelinePage({
  events,
  onFilterChange,
}: {
  events: TelemetryEventRecord[];
  onFilterChange: (filters: { eventType: string; severity: string; search: string }) => void;
}) {
  const [eventType, setEventType] = useState("");
  const [severity, setSeverity] = useState("");
  const [search, setSearch] = useState("");
  const [timeWindow, setTimeWindow] = useState<TimeWindowId>("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const update = (patch: { eventType?: string; severity?: string; search?: string }) => {
    const et = patch.eventType ?? eventType;
    const sv = patch.severity ?? severity;
    const q = patch.search ?? search;
    setEventType(et);
    setSeverity(sv);
    setSearch(q);
    onFilterChange({ eventType: et, severity: sv, search: q });
  };

  const visibleEvents = filterByMonotonicWindow(
    events,
    timeWindow,
    (e) => e.timestamp_monotonic_ns
  );
  const selected = visibleEvents.find((e) => e.id === selectedId) ?? visibleEvents[0] ?? null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Chronological event stream</h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Validated events ordered by target monotonic timestamp
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Category</span>
            <select
              value={eventType}
              onChange={(e) => update({ eventType: e.target.value })}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              <option value="">All types</option>
              <option value="task_activation">task_activation</option>
              <option value="deadline_violation">deadline_violation</option>
              <option value="cpu_sample">cpu_sample</option>
              <option value="memory_sample">memory_sample</option>
              <option value="agent_heartbeat">agent_heartbeat</option>
              <option value="agent_error">agent_error</option>
              <option value="connection_event">connection_event</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Severity</span>
            <select
              value={severity}
              onChange={(e) => update({ severity: e.target.value })}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              <option value="">All</option>
              <option value="critical">Critical</option>
              <option value="warning">Warning</option>
              <option value="info">Info</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Time window</span>
            <select
              aria-label="Timeline time window"
              value={timeWindow}
              onChange={(e) => setTimeWindow(e.target.value as TimeWindowId)}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              {TIME_WINDOW_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Search</span>
            <input
              type="search"
              value={search}
              onChange={(e) => update({ search: e.target.value })}
              placeholder="Search"
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)] placeholder:text-[var(--ng-muted)]"
            />
          </label>
        </div>
      </div>

      {visibleEvents.length === 0 ? (
        <EmptyState
          title="No matching events"
          detail="Adjust your timeline filters or start streaming telemetry from a target or simulator"
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.5fr_1fr]">
          <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Event timeline table">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Chronological telemetry event stream</caption>
                <thead>
                  <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                    <th scope="col" className="px-3 py-2 font-medium">Monotonic t</th>
                    <th scope="col" className="px-3 py-2 font-medium">Type</th>
                    <th scope="col" className="px-3 py-2 font-medium">Task</th>
                    <th scope="col" className="px-3 py-2 font-medium">Value</th>
                    <th scope="col" className="px-3 py-2 font-medium">Severity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ng-hairline)]">
                  {visibleEvents.map((ev) => (
                    <tr
                      key={ev.id}
                      onClick={() => setSelectedId(ev.id)}
                      className={`ng-transition cursor-pointer ${
                        selected?.id === ev.id ? "bg-[var(--ng-raised)]" : "hover:bg-[var(--ng-raised)]"
                      }`}
                    >
                      <th scope="row" className="mono px-3 py-2 font-normal text-[var(--ng-secondary)]">
                        {formatMonotonicNs(ev.timestamp_monotonic_ns)}
                        {ev.out_of_order && (
                          <span className="ml-2 rounded bg-[var(--ng-raised)] px-1.5 py-0.5 text-xs text-[var(--ng-warn)]">
                            Out of order
                          </span>
                        )}
                      </th>
                      <td className="mono px-3 py-2 text-[var(--ng-accent)]">{ev.event_type}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-text)]">{ev.task_name}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-secondary)]">
                        {formatMeasurement(ev.measurement, ev.measurement_unit)}
                      </td>
                      <td className="px-3 py-2">
                        <StatusBadge
                          tone={
                            ev.severity === "critical"
                              ? "critical"
                              : ev.severity === "warning" || ev.severity === "anomaly"
                                ? "warning"
                                : "info"
                          }
                          label={ev.severity.charAt(0).toUpperCase() + ev.severity.slice(1)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {selected && (
            <aside className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs">
              <h3 className="text-sm font-medium text-[var(--ng-text)]">Event payload detail</h3>
              <p className="mono mt-1 text-xs text-[var(--ng-muted)]">
                {selected.event_id} · schema v{selected.schema_version} · seq {selected.sequence_num ?? "n/a"}
              </p>
              <pre className="mono mt-4 max-h-[420px] overflow-auto rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4 text-xs text-[var(--ng-secondary)]">
                {JSON.stringify(selected, null, 2)}
              </pre>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
