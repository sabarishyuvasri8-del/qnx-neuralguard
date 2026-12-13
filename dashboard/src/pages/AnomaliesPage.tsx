import { useState } from "react";
import type { AnomalyItem } from "../types";
import { EmptyState, StatusBadge } from "../components/UiPrimitives";
import { formatMeasurement, formatMonotonicNs } from "../utils/format";
import {
  TIME_WINDOW_OPTIONS,
  filterByMonotonicWindow,
  type TimeWindowId,
} from "../utils/timeWindow";

const COMMON_METRICS = [
  "execution_duration_ns",
  "response_time_ns",
  "scheduling_latency_ns",
  "consecutive_deadline_misses",
  "memory_rss_bytes",
  "cpu_utilization_percent",
  "telemetry_interruption_sec",
  "multivariate_timing_vector",
];

export function AnomaliesPage({
  anomalies,
  onFilterChange,
}: {
  anomalies: AnomalyItem[];
  onFilterChange: (filters: {
    severity: string;
    taskName: string;
    metricName: string;
    resolved: string;
  }) => void;
}) {
  const [severity, setSeverity] = useState("");
  const [taskName, setTaskName] = useState("");
  const [metricName, setMetricName] = useState("");
  const [resolved, setResolved] = useState("");
  const [timeWindow, setTimeWindow] = useState<TimeWindowId>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const applyFilter = (next: {
    severity?: string;
    taskName?: string;
    metricName?: string;
    resolved?: string;
  }) => {
    const s = next.severity ?? severity;
    const t = next.taskName ?? taskName;
    const m = next.metricName ?? metricName;
    const r = next.resolved ?? resolved;
    setSeverity(s);
    setTaskName(t);
    setMetricName(m);
    setResolved(r);
    onFilterChange({ severity: s, taskName: t, metricName: m, resolved: r });
  };

  const visibleAnomalies = filterByMonotonicWindow(
    anomalies,
    timeWindow,
    (a) => a.detected_at_ns
  );
  const selected =
    visibleAnomalies.find((a) => a.anomaly_id === selectedId) ?? visibleAnomalies[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Explainable anomaly detection</h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Statistical deviations (Z-score, MAD, EWMA, linear trend, Isolation Forest) separated from confirmed deadline misses
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Severity</span>
            <select
              value={severity}
              onChange={(e) => applyFilter({ severity: e.target.value })}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              <option value="">All</option>
              <option value="critical">Critical</option>
              <option value="anomaly">Anomaly</option>
              <option value="warning">Warning</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Metric</span>
            <select
              aria-label="Metric filter"
              value={metricName}
              onChange={(e) => applyFilter({ metricName: e.target.value })}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              <option value="">All metrics</option>
              {COMMON_METRICS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">State</span>
            <select
              value={resolved}
              onChange={(e) => applyFilter({ resolved: e.target.value })}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)]"
            >
              <option value="">Active &amp; resolved</option>
              <option value="active">Active only</option>
              <option value="resolved">Resolved only</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Time window</span>
            <select
              aria-label="Anomaly time window"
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
            <span className="text-[var(--ng-secondary)]">Task filter</span>
            <input
              type="text"
              value={taskName}
              onChange={(e) => applyFilter({ taskName: e.target.value })}
              placeholder="sensor_pipeline"
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-1.5 text-[var(--ng-text)] placeholder:text-[var(--ng-muted)]"
            />
          </label>
        </div>
      </div>

      {visibleAnomalies.length === 0 ? (
        <EmptyState
          title="No anomalies detected"
          detail="All observed metrics are currently within statistical baselines for the active filter"
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.35fr_1fr]">
          <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
            <div className="table-wrapper" tabIndex={0} role="region" aria-label="Detected anomalies table">
              <table className="w-full border-collapse text-left text-xs">
                <caption className="sr-only">Detected statistical anomalies and resolution state</caption>
                <thead>
                  <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                    <th scope="col" className="px-3 py-2 font-medium">State</th>
                    <th scope="col" className="px-3 py-2 font-medium">Task and metric</th>
                    <th scope="col" className="px-3 py-2 font-medium">Observed vs baseline</th>
                    <th scope="col" className="px-3 py-2 font-medium">Algorithm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--ng-hairline)]">
                  {visibleAnomalies.map((a) => {
                    const sevLabel = a.severity.charAt(0).toUpperCase() + a.severity.slice(1);
                    return (
                      <tr
                        key={a.anomaly_id}
                        onClick={() => setSelectedId(a.anomaly_id)}
                        className={`ng-transition cursor-pointer ${
                          selected?.anomaly_id === a.anomaly_id
                            ? "bg-[var(--ng-raised)]"
                            : "hover:bg-[var(--ng-raised)]"
                        }`}
                      >
                        <td className="px-3 py-2">
                          {a.resolved ? (
                            <StatusBadge tone="ok" label="Resolved" />
                          ) : (
                            <StatusBadge
                              tone={a.severity === "critical" ? "critical" : "warning"}
                              label={sevLabel}
                            />
                          )}
                        </td>
                        <th scope="row" className="px-3 py-2 font-normal">
                          <div className="mono font-medium text-[var(--ng-text)]">{a.task_name}</div>
                          <div className="mono text-xs text-[var(--ng-muted)]">{a.metric_name}</div>
                        </th>
                        <td className="mono px-3 py-2 text-[var(--ng-text)]">
                          <div>{formatMeasurement(a.observed_value, a.unit)}</div>
                          <div className="text-xs text-[var(--ng-muted)]">
                            base {formatMeasurement(a.expected_baseline, a.unit)}
                          </div>
                        </td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">
                          {a.algorithm} · {(a.confidence * 100).toFixed(0)}%
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {selected && (
            <aside className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs">
              <h3 className="text-sm font-medium text-[var(--ng-text)]">Anomaly evidence inspector</h3>
              <p className="mono mt-1 text-xs text-[var(--ng-muted)]">
                {selected.anomaly_id} · @ {formatMonotonicNs(selected.detected_at_ns)}
              </p>

              <div className="mt-4 rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
                <div className="font-medium text-[var(--ng-text)]">Statistical evidence</div>
                <pre className="mono mt-2 overflow-x-auto text-xs text-[var(--ng-secondary)]">
                  {JSON.stringify(selected.evidence, null, 2)}
                </pre>
              </div>

              <div className="mt-4">
                <div className="font-medium text-[var(--ng-text)]">Supporting event IDs</div>
                <div className="mono mt-2 flex flex-wrap gap-2">
                  {selected.supporting_event_ids.map((eid) => (
                    <span key={eid} className="rounded bg-[var(--ng-raised)] px-2 py-1 text-xs text-[var(--ng-secondary)]">
                      {eid}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-4">
                <div className="font-medium text-[var(--ng-text)]">Recommended investigation</div>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--ng-secondary)]">
                  {selected.investigation_steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ul>
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
