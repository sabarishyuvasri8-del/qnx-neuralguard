import type { TaskSummary, TelemetryEventRecord } from "../types";
import { EmptyState } from "../components/UiPrimitives";
import { formatBytes, formatNsAsMs } from "../utils/format";

export function ProcessesPage({
  processes,
  threads,
  tasks,
}: {
  processes: TelemetryEventRecord[];
  threads: TelemetryEventRecord[];
  tasks: TaskSummary[];
}) {
  if (processes.length === 0 && threads.length === 0 && tasks.length === 0) {
    return (
      <EmptyState
        title="No process or thread snapshots available"
        detail="Connect neuralguard_agent on your QNX 8.0 target to inspect PIDs, TIDs, priorities, and policies"
      />
    );
  }

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <h2 className="text-sm font-medium text-[var(--ng-text)]">Process inventory</h2>
        <p className="mt-1 mb-4 text-xs text-[var(--ng-secondary)]">
          Attributes unavailable on the target are marked Unavailable rather than synthesized
        </p>

        {processes.length === 0 ? (
          <p className="text-xs text-[var(--ng-muted)]">No process_snapshot telemetry received.</p>
        ) : (
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Process inventory table">
            <table className="w-full border-collapse text-left text-xs">
              <caption className="sr-only">Monitored processes</caption>
              <thead>
                <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                  <th scope="col" className="px-3 py-2 font-medium">PID</th>
                  <th scope="col" className="px-3 py-2 font-medium">Name / task</th>
                  <th scope="col" className="px-3 py-2 font-medium">Threads</th>
                  <th scope="col" className="px-3 py-2 font-medium">Memory RSS</th>
                  <th scope="col" className="px-3 py-2 font-medium">Priority</th>
                  <th scope="col" className="px-3 py-2 font-medium">Policy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--ng-hairline)]">
                {processes.map((p) => {
                  const m = p.metadata;
                  return (
                    <tr key={`${p.source_id}-${p.process_id}-${p.task_name}`}>
                      <th scope="row" className="mono px-3 py-2 text-[var(--ng-accent)]">{p.process_id}</th>
                      <td className="mono px-3 py-2 text-[var(--ng-text)]">{String(m.name ?? p.task_name)}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.num_threads !== undefined && m.num_threads !== null ? String(m.num_threads) : "Unavailable"}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{formatBytes(m.rss_bytes as number | null | undefined)}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.priority !== undefined && m.priority !== null ? String(m.priority) : "Unavailable"}</td>
                      <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.sched_policy !== undefined && m.sched_policy !== null ? String(m.sched_policy) : "Unavailable"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <h2 className="mb-4 text-sm font-medium text-[var(--ng-text)]">Thread and scheduling explorer</h2>
        <div className="table-wrapper" tabIndex={0} role="region" aria-label="Thread explorer table">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">Monitored threads and scheduling metadata</caption>
            <thead>
              <tr className="border-b border-[var(--ng-hairline)] text-[var(--ng-secondary)]">
                <th scope="col" className="px-3 py-2 font-medium">PID : TID</th>
                <th scope="col" className="px-3 py-2 font-medium">Thread / task</th>
                <th scope="col" className="px-3 py-2 font-medium">State</th>
                <th scope="col" className="px-3 py-2 font-medium">Priority</th>
                <th scope="col" className="px-3 py-2 font-medium">Policy</th>
                <th scope="col" className="px-3 py-2 font-medium">CPU time</th>
                <th scope="col" className="px-3 py-2 font-medium">Observed avg exec</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ng-hairline)]">
              {threads.map((th) => {
                const m = th.metadata;
                const taskMatch = tasks.find((t) => t.task_name === th.task_name);
                return (
                  <tr key={`${th.source_id}-${th.process_id}-${th.thread_id}-${th.task_name}`}>
                    <th scope="row" className="mono px-3 py-2 text-[var(--ng-accent)]">
                      {th.process_id}:{th.thread_id}
                    </th>
                    <td className="mono px-3 py-2 text-[var(--ng-text)]">{String(m.name ?? th.task_name)}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.state !== undefined && m.state !== null ? String(m.state) : "Unavailable"}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.priority !== undefined && m.priority !== null ? String(m.priority) : "Unavailable"}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-secondary)]">{m.sched_policy !== undefined && m.sched_policy !== null ? String(m.sched_policy) : "Unavailable"}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-muted)]">{formatNsAsMs(m.cpu_time_ns as number | null | undefined)}</td>
                    <td className="mono px-3 py-2 text-[var(--ng-text)]">{taskMatch ? formatNsAsMs(taskMatch.avg_execution_ns) : "Unavailable"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
