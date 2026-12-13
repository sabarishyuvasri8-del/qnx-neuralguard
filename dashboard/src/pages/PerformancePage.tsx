import { useState } from "react";
import type { TaskActivation, TaskSummary, TelemetryEventRecord } from "../types";
import { TimeSeriesChart } from "../charts/TimeSeriesChart";
import { EmptyState } from "../components/UiPrimitives";
import { formatNsAsMs, formatNsAsUs } from "../utils/format";
import {
  TIME_WINDOW_OPTIONS,
  filterByMonotonicWindow,
  type TimeWindowId,
} from "../utils/timeWindow";

export function PerformancePage({
  tasks,
  selectedTask,
  onSelectTask,
  activations,
  cpuSeries,
  memorySeries,
}: {
  tasks: TaskSummary[];
  selectedTask: string;
  onSelectTask: (name: string) => void;
  activations: TaskActivation[];
  cpuSeries: TelemetryEventRecord[];
  memorySeries: TelemetryEventRecord[];
}) {
  const [timeWindow, setTimeWindow] = useState<TimeWindowId>("all");

  const validActs = filterByMonotonicWindow(
    activations.filter((a) => a.valid),
    timeWindow,
    (a) => a.completion_ns
  );
  const filteredCpu = filterByMonotonicWindow(
    cpuSeries,
    timeWindow,
    (c) => c.timestamp_monotonic_ns
  );
  const filteredMem = filterByMonotonicWindow(
    memorySeries,
    timeWindow,
    (m) => m.timestamp_monotonic_ns
  );

  const currentSummary = tasks.find((t) => t.task_name === selectedTask) ?? tasks[0];

  const timingPoints = validActs.map((act) => ({
    xLabel: `#${act.activation_id}`,
    values: {
      exec: act.execution_duration_ns !== null ? act.execution_duration_ns / 1e6 : null,
      resp: act.response_time_ns !== null ? act.response_time_ns / 1e6 : null,
    },
  }));

  const schedPoints = validActs.map((act) => ({
    xLabel: `#${act.activation_id}`,
    values: {
      sched: act.scheduling_latency_ns !== null ? act.scheduling_latency_ns / 1e6 : null,
      jitter: act.abs_release_jitter_ns !== null ? act.abs_release_jitter_ns / 1e6 : null,
    },
  }));

  const resourcePoints = filteredCpu.map((c, idx) => {
    const m = filteredMem[idx];
    return {
      xLabel: `${(c.timestamp_monotonic_ns / 1e9).toFixed(2)}s`,
      values: {
        cpu: c.measurement,
        memMb: m && m.measurement !== null ? m.measurement / (1024 * 1024) : null,
      },
    };
  });

  const memOnlyPoints = filteredMem.map((m) => ({
    xLabel: `${(m.timestamp_monotonic_ns / 1e9).toFixed(2)}s`,
    values: {
      memMb: m.measurement !== null ? m.measurement / (1024 * 1024) : null,
    },
  }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Execution and response trends</h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Execution duration E = f - s, scheduling latency L = s - r, and response time R = f - r
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className="inline-flex rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-0.5"
            role="group"
            aria-label="Time window"
          >
            {TIME_WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeWindow(opt.id)}
                className={`ng-transition rounded px-2.5 py-1 text-xs ${
                  timeWindow === opt.id
                    ? "bg-[var(--ng-raised)] font-medium text-[var(--ng-text)]"
                    : "text-[var(--ng-muted)] hover:text-[var(--ng-text)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="perf-task-select" className="text-xs text-[var(--ng-secondary)]">
              Task
            </label>
            <select
              id="perf-task-select"
              value={selectedTask}
              onChange={(e) => onSelectTask(e.target.value)}
              className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-xs text-[var(--ng-text)]"
            >
              <option value="">All tasks</option>
              {tasks.map((t) => (
                <option key={t.task_name} value={t.task_name}>
                  {t.task_name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {validActs.length === 0 && filteredCpu.length === 0 && filteredMem.length === 0 ? (
        <EmptyState
          title="No performance samples recorded"
          detail="Stream telemetry from neuralguard_agent on your QNX 8.0 target or widen the time window"
        />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <TimeSeriesChart
              title="Execution duration vs. response time"
              description="Compares in-task execution span against end-to-end response time and relative deadline D."
              unit="ms"
              points={timingPoints}
              series={[
                { key: "exec", label: "Execution (f - s)", color: "var(--ng-accent)" },
                { key: "resp", label: "Response (f - r)", color: "var(--ng-secondary)" },
              ]}
              threshold={
                currentSummary
                  ? {
                      value: currentSummary.relative_deadline_ns / 1e6,
                      label: "Relative deadline",
                    }
                  : undefined
              }
            />

            <TimeSeriesChart
              title="Scheduling latency and release jitter"
              description="Separates dispatch wait time (s - r) from periodic release deviation |r - t_nom|."
              unit="ms"
              points={schedPoints}
              series={[
                { key: "sched", label: "Scheduling latency", color: "var(--ng-warn)" },
                { key: "jitter", label: "Abs release jitter", color: "var(--ng-secondary)" },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <TimeSeriesChart
              title="System CPU utilization"
              description="Target CPU consumption percentage over monotonic time."
              unit="%"
              points={resourcePoints}
              series={[{ key: "cpu", label: "CPU %", color: "var(--ng-accent)" }]}
            />
            <TimeSeriesChart
              title="Memory consumption trend"
              description="Measured RSS memory trajectory in MiB."
              unit="MiB"
              points={memOnlyPoints}
              series={[{ key: "memMb", label: "Memory RSS", color: "var(--ng-ok)" }]}
            />
          </div>

          {tasks.length > 0 && (
            <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
              <h3 className="mb-4 text-sm font-medium text-[var(--ng-text)]">
                Per-task statistical timing aggregates
              </h3>
              <div className="table-wrapper" tabIndex={0} role="region" aria-label="Statistical timing aggregates">
                <table className="w-full border-collapse text-left text-xs">
                  <caption className="sr-only">Per-task average, max, standard deviation, p95, and p99 timing statistics</caption>
                  <thead>
                    <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                      <th scope="col" className="px-3 py-2 font-medium">Task</th>
                      <th scope="col" className="px-3 py-2 font-medium">Avg exec</th>
                      <th scope="col" className="px-3 py-2 font-medium">Std exec</th>
                      <th scope="col" className="px-3 py-2 font-medium">P95 exec</th>
                      <th scope="col" className="px-3 py-2 font-medium">P99 exec</th>
                      <th scope="col" className="px-3 py-2 font-medium">Max exec</th>
                      <th scope="col" className="px-3 py-2 font-medium">Avg sched</th>
                      <th scope="col" className="px-3 py-2 font-medium">Avg jitter</th>
                      <th scope="col" className="px-3 py-2 font-medium">Miss rate</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ng-hairline)]">
                    {tasks.map((t) => (
                      <tr key={t.task_name}>
                        <th scope="row" className="mono px-3 py-2 font-medium text-[var(--ng-text)]">{t.task_name}</th>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.avg_execution_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsUs(t.std_execution_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.p95_execution_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.p99_execution_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsMs(t.max_execution_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatNsAsUs(t.avg_scheduling_latency_ns)}</td>
                        <td className="mono px-3 py-2 text-[var(--ng-secondary)]">
                          {t.avg_abs_release_jitter_ns !== null
                            ? formatNsAsUs(t.avg_abs_release_jitter_ns)
                            : "Unavailable"}
                        </td>
                        <td className="mono px-3 py-2 text-[var(--ng-text)]">{(t.miss_rate * 100).toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
