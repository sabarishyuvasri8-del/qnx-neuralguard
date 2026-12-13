import { useState } from "react";
import type { TaskActivation, TaskSummary } from "../types";
import { DeadlineGanttChart } from "../charts/DeadlineGanttChart";
import { StatusBadge } from "../components/UiPrimitives";
import { formatMonotonicNs, formatNsAsMs, formatNsAsUs } from "../utils/format";

export function DeadlineObservatoryPage({
  tasks,
  activations,
  selectedTask,
  onSelectTask,
}: {
  tasks: TaskSummary[];
  activations: TaskActivation[];
  selectedTask: string;
  onSelectTask: (name: string) => void;
}) {
  const [selectedAct, setSelectedAct] = useState<TaskActivation | null>(null);
  const current = selectedAct ?? activations[activations.length - 1] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Activation deadline verification</h2>
          <p className="mt-1 text-xs text-[var(--ng-secondary)]">
            Deterministic verification of R = L_sched + E_wall against configured relative deadline D
          </p>
        </div>

        <div className="flex items-center gap-3">
          <label htmlFor="obs-task-select" className="text-xs text-[var(--ng-secondary)]">
            Filter task
          </label>
          <select
            id="obs-task-select"
            value={selectedTask}
            onChange={(e) => {
              onSelectTask(e.target.value);
              setSelectedAct(null);
            }}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.6fr_1fr]">
        <DeadlineGanttChart
          activations={activations}
          selectedId={current?.id ?? null}
          onSelect={setSelectedAct}
        />

        <aside
          aria-label="Selected activation proof"
          className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5"
        >
          <h3 className="text-sm font-medium text-[var(--ng-text)]">Activation timing proof</h3>
          {!current ? (
            <p className="mt-3 text-xs text-[var(--ng-secondary)]">
              Select an activation bar to inspect release, start, completion, and deadline margin
            </p>
          ) : (
            <div className="mt-4 space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="mono font-medium text-[var(--ng-accent)]">
                  {current.task_name} #{current.activation_id}
                </span>
                {!current.valid ? (
                  <StatusBadge tone="critical" label="Clock error" />
                ) : current.deadline_met ? (
                  <StatusBadge tone="ok" label="Deadline met" />
                ) : (
                  <StatusBadge tone="critical" label="Missed deadline" />
                )}
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
                <dt className="text-[var(--ng-muted)]">Release (r)</dt>
                <dd className="mono text-right text-[var(--ng-text)]">{formatMonotonicNs(current.release_ns)}</dd>

                <dt className="text-[var(--ng-muted)]">Start (s)</dt>
                <dd className="mono text-right text-[var(--ng-text)]">{formatMonotonicNs(current.start_ns)}</dd>

                <dt className="text-[var(--ng-muted)]">Completion (f)</dt>
                <dd className="mono text-right text-[var(--ng-text)]">{formatMonotonicNs(current.completion_ns)}</dd>

                <dt className="text-[var(--ng-muted)]">Sched latency (s - r)</dt>
                <dd className="mono text-right text-[var(--ng-warn)]">{formatNsAsUs(current.scheduling_latency_ns)}</dd>

                <dt className="text-[var(--ng-muted)]">Exec duration (f - s)</dt>
                <dd className="mono text-right text-[var(--ng-accent)]">{formatNsAsMs(current.execution_duration_ns, 3)}</dd>

                <dt className="text-[var(--ng-muted)]">Thread CPU time</dt>
                <dd className="mono text-right text-[var(--ng-secondary)]">{formatNsAsMs(current.cpu_time_ns, 3)}</dd>

                <dt className="text-[var(--ng-muted)]">Response time (f - r)</dt>
                <dd className="mono text-right font-medium text-[var(--ng-text)]">{formatNsAsMs(current.response_time_ns, 3)}</dd>

                <dt className="text-[var(--ng-muted)]">Relative deadline (D)</dt>
                <dd className="mono text-right text-[var(--ng-secondary)]">{formatNsAsMs(current.relative_deadline_ns, 3)}</dd>

                <dt className="text-[var(--ng-muted)]">Slack (D - R)</dt>
                <dd className={`mono text-right font-medium ${(current.slack_ns ?? 0) < 0 ? "text-[var(--ng-crit)]" : "text-[var(--ng-ok)]"}`}>
                  {formatNsAsMs(current.slack_ns, 3)}
                </dd>

                <dt className="text-[var(--ng-muted)]">Release jitter (r - t_nom)</dt>
                <dd className="mono text-right text-[var(--ng-secondary)]">{formatNsAsUs(current.release_jitter_ns)}</dd>

                <dt className="text-[var(--ng-muted)]">Exec budget overrun</dt>
                <dd className="mono text-right text-[var(--ng-secondary)]">
                  {current.execution_overrun ? formatNsAsMs(current.execution_budget_overrun_ns, 3) : "None"}
                </dd>
              </dl>

              {current.error_reason && (
                <p className="rounded-lg border border-[var(--ng-crit)] bg-[var(--ng-bg)] p-3 text-[var(--ng-text)]">
                  {current.error_reason}
                </p>
              )}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
