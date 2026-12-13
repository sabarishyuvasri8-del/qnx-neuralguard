import { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import type { OverviewResponse, TaskSummary } from "../types";
import { EmptyState, MetricCard, StatusBadge } from "../components/UiPrimitives";
import { api } from "../services/api";
import { formatBytes, formatMonotonicNs, formatNsAsMs, formatPercent } from "../utils/format";

export function OverviewPage({
  overview,
  tasks,
  onReset,
  onTraceReplayed,
}: {
  overview: OverviewResponse | null;
  tasks: TaskSummary[];
  onReset: () => void;
  onTraceReplayed?: () => void;
}) {
  const [benchmark, setBenchmark] = useState<Awaited<ReturnType<typeof api.getBenchmark>> | null>(null);
  const [traceStatus, setTraceStatus] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    api
      .getBenchmark()
      .then((res) => {
        if (active) setBenchmark(res);
      })
      .catch(() => {
        if (active) setBenchmark(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleExportTrace = async () => {
    setTraceStatus(null);
    try {
      const ndjson = await api.exportTraceNdjson();
      if (!ndjson.trim()) {
        setTraceStatus("No events available to export yet.");
        return;
      }
      const blob = new Blob([ndjson], { type: "application/x-ndjson;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "neuralguard-trace.ndjson";
      a.click();
      URL.revokeObjectURL(url);
      setTraceStatus("Exported trace as neuralguard-trace.ndjson.");
    } catch (err) {
      setTraceStatus(err instanceof Error ? err.message : "Trace export failed");
    }
  };

  const handleReplayFile = async (file: File | undefined) => {
    if (!file) return;
    setTraceStatus("Replaying trace...");
    try {
      const text = await file.text();
      const res = await api.replayTraceNdjson(text);
      setTraceStatus(
        `Replayed ${res.events_accepted}/${res.frames_total} frames (${res.events_rejected} rejected).`
      );
      onTraceReplayed?.();
    } catch (err) {
      setTraceStatus(err instanceof Error ? err.message : "Trace replay failed");
    }
  };
  if (!overview) {
    return (
      <EmptyState
        title="Connecting to host engine"
        detail="Waiting for host telemetry overview response from 127.0.0.1:8080"
      />
    );
  }

  const src = overview.primary_source;
  const targetConnected = overview.target_connected;

  return (
    <div className="space-y-6">
      <section aria-labelledby="overview-kpi-heading">
        <h2 id="overview-kpi-heading" className="mb-3 text-sm font-medium text-[var(--ng-text)]">
          System summary
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Target link"
            value={
              src
                ? overview.qnx_target_connected
                  ? "QNX live"
                  : src.source_kind === "qnx_target"
                    ? "QNX captured"
                    : "Connected"
                : "Listening"
            }
            subvalue={src ? `${src.source_id} · QNX ${src.qnx_version ?? "8.0.0"}` : "TCP ingest 127.0.0.1:9100"}
            tone={
              overview.qnx_target_connected || src?.source_kind === "qnx_target"
                ? "ok"
                : targetConnected
                  ? "warning"
                  : "neutral"
            }
            tooltip="Live or captured QNX 8.0 target telemetry connection state on TCP port 9100."
          />

          <MetricCard
            label="Deadline violations"
            value={String(overview.total_deadline_violations)}
            subvalue={`${overview.total_execution_overruns} execution budget overruns`}
            tone={overview.total_deadline_violations > 0 ? "critical" : "ok"}
            tooltip="Confirmed deterministic violations where response time R = f - r exceeded relative deadline D."
          />

          <MetricCard
            label="Active anomalies"
            value={String(overview.active_anomalies)}
            subvalue={`${overview.total_anomalies} total · ${overview.diagnostics_count} diagnostics`}
            tone={overview.active_anomalies > 0 ? "warning" : "ok"}
            tooltip="Statistical deviations detected independently of deterministic deadline rules."
          />

          <MetricCard
            label="Monitored tasks"
            value={String(overview.active_monitored_tasks)}
            subvalue={`Host ${overview.host_status} · ${src?.qnx_version ?? "QNX Unavailable"}`}
            tone={overview.active_monitored_tasks > 0 ? "ok" : "neutral"}
          />
        </div>

        <dl className="mt-4 grid grid-cols-2 gap-4 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-4 sm:grid-cols-4">
          <div>
            <dt className="text-xs text-[var(--ng-muted)]">Target OS / arch</dt>
            <dd className="mono mt-1 text-xs text-[var(--ng-text)]">
              {src?.target_os ?? "Unavailable"} · {src?.target_arch ?? "Unavailable"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--ng-muted)]">CPU utilization</dt>
            <dd className="mono mt-1 text-xs text-[var(--ng-text)]">
              {formatPercent(overview.cpu_utilization_percent)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--ng-muted)]">Memory utilization</dt>
            <dd className="mono mt-1 text-xs text-[var(--ng-text)]">
              {formatBytes(overview.memory_utilization_bytes)}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--ng-muted)]">Agent health · last timestamp</dt>
            <dd className="mono mt-1 text-xs text-[var(--ng-text)]">
              {formatMonotonicNs(src?.last_monotonic_ns)} · drops {src?.dropped_events ?? "Unavailable"}
            </dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="overview-tasks-heading" className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
        <h2 id="overview-tasks-heading" className="mb-4 text-sm font-medium text-[var(--ng-text)]">
          Monitored real-time tasks
        </h2>
        {tasks.length === 0 ? (
          <EmptyState
            title="No monitored tasks yet"
            detail="Run neuralguard_agent on your QNX 8.0 target streaming to 127.0.0.1:9100"
          />
        ) : (
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Monitored real-time task summary">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Monitored task execution, response, and deadline metrics</caption>
              <thead>
                <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                  <th scope="col" className="px-3 py-2 font-medium">Task</th>
                  <th scope="col" className="px-3 py-2 font-medium">Status</th>
                  <th scope="col" className="px-3 py-2 font-medium">Activations</th>
                  <th scope="col" className="px-3 py-2 font-medium">Avg exec</th>
                  <th scope="col" className="px-3 py-2 font-medium">Max resp</th>
                  <th scope="col" className="px-3 py-2 font-medium">Deadline</th>
                  <th scope="col" className="px-3 py-2 font-medium">Misses</th>
                  <th scope="col" className="px-3 py-2 font-medium">Priority / policy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ng-hairline)]">
                {tasks.map((t) => (
                  <tr key={`${t.source_id}-${t.task_name}`} className="ng-transition hover:bg-[var(--ng-raised)]">
                    <th scope="row" className="mono px-3 py-2 font-medium text-[var(--ng-text)]">
                      {t.task_name}
                    </th>
                    <td className="px-3 py-2">
                      {t.current_consecutive_misses > 0 ? (
                        <StatusBadge tone="critical" label={`Miss streak (${t.current_consecutive_misses})`} />
                      ) : t.missed_deadlines > 0 ? (
                        <StatusBadge tone="warning" label="Historical misses" />
                      ) : (
                        <StatusBadge tone="ok" label="Healthy" />
                      )}
                    </td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{t.valid_activations}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.avg_execution_ns)}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.max_response_ns)}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.relative_deadline_ns)}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-text)]">{t.missed_deadlines}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-muted)]">
                      {t.priority ?? "Unavailable"} / {t.sched_policy ?? "Unavailable"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-labelledby="pipeline-heading" className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 id="pipeline-heading" className="text-sm font-medium text-[var(--ng-text)]">
              Real-time telemetry pipeline
            </h2>
            <p className="mt-1 text-xs text-[var(--ng-secondary)]">
              End-to-end dataflow from QNX 8.0 <span className="mono">CLOCK_MONOTONIC</span> instrumentation to deterministic deadline and statistical analysis.
            </p>
          </div>
          <button
            type="button"
            onClick={onReset}
            className="ng-transition inline-flex h-9 min-h-11 items-center rounded-lg border border-[var(--ng-hairline-strong)] bg-[var(--ng-raised)] px-3 text-xs font-medium text-[var(--ng-text)] hover:opacity-90 active:scale-[0.98] sm:min-h-9"
          >
            Reset telemetry
          </button>
        </div>

        <div
          className="mt-4 overflow-x-auto rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-3"
          aria-label="Telemetry processing pipeline"
        >
          <svg
            viewBox="0 0 760 56"
            className="h-14 w-full min-w-[560px]"
            role="img"
            aria-label="QNX 8.0 Target Agent -> TCP/JSON Schema Validation -> Deterministic Deadline Engine -> Advisory Diagnostics"
          >
            <g fill="none" stroke="var(--ng-hairline-strong)" strokeWidth="1.2">
              <rect x="4" y="8" width="160" height="40" rx="8" fill="var(--ng-surface)" />
              <rect x="196" y="8" width="168" height="40" rx="8" fill="var(--ng-surface)" />
              <rect x="396" y="8" width="168" height="40" rx="8" fill="var(--ng-surface)" />
              <rect x="596" y="8" width="160" height="40" rx="8" fill="var(--ng-surface)" />
              <path d="M164 28h28m-5-4 5 4-5 4" stroke="var(--ng-accent)" />
              <path d="M364 28h28m-5-4 5 4-5 4" stroke="var(--ng-accent)" />
              <path d="M564 28h28m-5-4 5 4-5 4" stroke="var(--ng-accent)" />
            </g>
            <g fontFamily="var(--font-mono, monospace)" fontSize="10" fill="var(--ng-text)">
              <text x="16" y="25" fontWeight="600">1. QNX 8.0 Agent</text>
              <text x="16" y="39" fill="var(--ng-secondary)">CLOCK_MONOTONIC</text>
              <text x="208" y="25" fontWeight="600">2. Host Collector</text>
              <text x="208" y="39" fill="var(--ng-secondary)">Schema + SQLite</text>
              <text x="408" y="25" fontWeight="600">3. Deadline Engine</text>
              <text x="408" y="39" fill="var(--ng-secondary)">R = f - r vs D</text>
              <text x="608" y="25" fontWeight="600">4. Advisory AI</text>
              <text x="608" y="39" fill="var(--ng-secondary)">Z-score + Evidence</text>
            </g>
          </svg>
        </div>
      </section>

      <section
        aria-labelledby="overhead-trace-heading"
        className="grid grid-cols-1 gap-4 lg:grid-cols-2"
      >
        <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
          <h2 id="overhead-trace-heading" className="text-sm font-medium text-[var(--ng-text)]">
            Measured agent &amp; collector overhead
          </h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            {benchmark?.note ?? "Run scripts/benchmark_overhead.py to record C11 ring-buffer and SQLite measurements."}
          </p>
          {benchmark?.available && benchmark.c11_agent_core_host_measured ? (
            <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
              <div className="rounded-lg bg-[var(--ng-bg)] p-3">
                <dt className="text-[var(--ng-muted)]">C11 ring+eval p50/p99</dt>
                <dd className="mono mt-1 font-medium text-[var(--ng-text)]">
                  {benchmark.c11_agent_core_host_measured.p50_ns} / {benchmark.c11_agent_core_host_measured.p99_ns} ns
                </dd>
              </div>
              <div className="rounded-lg bg-[var(--ng-bg)] p-3">
                <dt className="text-[var(--ng-muted)]">Bounded ring footprint</dt>
                <dd className="mono mt-1 font-medium text-[var(--ng-text)]">
                  {(benchmark.c11_agent_core_host_measured.recorder_bytes / 1024).toFixed(0)} KiB ({benchmark.c11_agent_core_host_measured.ring_capacity} slots)
                </dd>
              </div>
              <div className="rounded-lg bg-[var(--ng-bg)] p-3">
                <dt className="text-[var(--ng-muted)]">Host SQLite throughput</dt>
                <dd className="mono mt-1 font-medium text-[var(--ng-text)]">
                  {benchmark.host_collector_sqlite_measured?.throughput_events_per_sec ?? "Unavailable"} ev/s
                </dd>
              </div>
            </dl>
          ) : (
            <div className="mono mt-4 rounded-lg bg-[var(--ng-bg)] p-3 text-xs text-[var(--ng-muted)]">
              Benchmark data unavailable
            </div>
          )}
        </div>

        <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Deterministic trace export &amp; replay</h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Save the active telemetry stream as <span className="mono">.ndjson</span> or replay a captured incident trace through the collector.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleExportTrace()}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-lg border border-[var(--ng-hairline-strong)] bg-[var(--ng-raised)] px-3 text-xs font-medium text-[var(--ng-text)] hover:opacity-90 sm:min-h-9"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Export .ndjson trace</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ndjson,.jsonl,.txt"
              className="hidden"
              onChange={(e) => {
                void handleReplayFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-lg bg-[var(--ng-btn-primary-bg)] px-3.5 text-xs font-medium text-[var(--ng-btn-primary-text)] hover:opacity-90 sm:min-h-9"
            >
              <Upload className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              <span>Replay .ndjson trace</span>
            </button>
          </div>
          {traceStatus && (
            <p className="mono mt-3 text-xs text-[var(--ng-accent)]">{traceStatus}</p>
          )}
        </div>
      </section>
    </div>
  );
}
