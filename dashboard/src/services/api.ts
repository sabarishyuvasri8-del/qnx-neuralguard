import type {
  AnomalyItem,
  DiagnosticItem,
  HostConfigPayload,
  OverviewResponse,
  TaskActivation,
  TaskSummary,
  TelemetryEventRecord,
} from "../types";

interface QnxSnapshotBundle {
  captured_from: string;
  overview: OverviewResponse;
  tasks: { tasks: TaskSummary[] };
  activations: { activations: TaskActivation[] };
  timeseries: { cpu: TelemetryEventRecord[]; memory: TelemetryEventRecord[] };
  anomalies: { anomalies: AnomalyItem[] };
  diagnostics: { diagnostics: DiagnosticItem[] };
  processes: { processes: TelemetryEventRecord[]; threads: TelemetryEventRecord[] };
  events: { events: TelemetryEventRecord[] };
  config: HostConfigPayload;
  benchmark: {
    available: boolean;
    c11_agent_core_host_measured?: {
      iterations: number;
      p50_ns: number;
      p95_ns: number;
      p99_ns: number;
      max_ns: number;
      recorder_bytes: number;
      tracker_bytes: number;
      ring_capacity: number;
    };
    host_collector_sqlite_measured?: {
      frames: number;
      throughput_events_per_sec: number;
      p50_ms: number;
      p95_ms: number;
      p99_ms: number;
    };
    note?: string;
  };
}

let snapshotCachePromise: Promise<QnxSnapshotBundle> | null = null;
let usingStaticSnapshot = false;

async function loadSnapshot(): Promise<QnxSnapshotBundle> {
  if (!snapshotCachePromise) {
    snapshotCachePromise = fetch("/qnx-snapshot.json").then(async (res) => {
      if (!res.ok) {
        throw new Error(`Snapshot unavailable (${res.status})`);
      }
      const data = (await res.json()) as QnxSnapshotBundle;
      usingStaticSnapshot = true;
      return data;
    });
  }
  return snapshotCachePromise;
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const contentType = res.headers.get("content-type") ?? "";
  if (!res.ok || !contentType.includes("application/json")) {
    const detail = await res.text();
    throw new Error(`HTTP ${res.status}: ${detail.slice(0, 120)}`);
  }
  usingStaticSnapshot = false;
  return (await res.json()) as T;
}

async function fetchWithSnapshot<T>(
  url: string,
  fromSnapshot: (snap: QnxSnapshotBundle) => T,
  init?: RequestInit
): Promise<T> {
  if (usingStaticSnapshot && (!init || !init.method || init.method === "GET")) {
    const snap = await loadSnapshot();
    return fromSnapshot(snap);
  }
  try {
    return await fetchJson<T>(url, init);
  } catch (err) {
    if (init?.method && init.method !== "GET") {
      throw err;
    }
    const snap = await loadSnapshot();
    return fromSnapshot(snap);
  }
}

function buildParams(entries: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(entries)) {
    if (v !== undefined && v !== "") {
      params.set(k, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export const api = {
  isStaticSnapshot: () => usingStaticSnapshot,

  getOverview: (sourceId?: string) =>
    fetchWithSnapshot<OverviewResponse>(
      `/api/overview${buildParams({ source_id: sourceId })}`,
      (s) => s.overview
    ),

  getTasks: (sourceId?: string) =>
    fetchWithSnapshot<{ tasks: TaskSummary[] }>(
      `/api/tasks${buildParams({ source_id: sourceId })}`,
      (s) => ({
        tasks: sourceId ? s.tasks.tasks.filter((t) => t.source_id === sourceId) : s.tasks.tasks,
      })
    ),

  getActivations: (taskName?: string, limit = 400, sourceId?: string) =>
    fetchWithSnapshot<{ activations: TaskActivation[] }>(
      `/api/activations${buildParams({ limit, task_name: taskName, source_id: sourceId })}`,
      (s) => ({
        activations: s.activations.activations
          .filter((a) => (!sourceId || a.source_id === sourceId) && (!taskName || a.task_name === taskName))
          .slice(0, limit),
      })
    ),

  getTimeSeries: (limit = 300, sourceId?: string) =>
    fetchWithSnapshot<{ cpu: TelemetryEventRecord[]; memory: TelemetryEventRecord[] }>(
      `/api/timeseries${buildParams({ limit, source_id: sourceId })}`,
      (s) => ({
        cpu: s.timeseries.cpu.filter((e) => !sourceId || e.source_id === sourceId).slice(0, limit),
        memory: s.timeseries.memory.filter((e) => !sourceId || e.source_id === sourceId).slice(0, limit),
      })
    ),

  getAnomalies: (filters?: {
    severity?: string;
    taskName?: string;
    metricName?: string;
    resolved?: string;
    sourceId?: string;
  }) => {
    const resolvedParam =
      filters?.resolved === "active"
        ? "false"
        : filters?.resolved === "resolved"
          ? "true"
          : undefined;
    return fetchWithSnapshot<{ anomalies: AnomalyItem[] }>(
      `/api/anomalies${buildParams({
        limit: 200,
        severity: filters?.severity,
        task_name: filters?.taskName,
        metric_name: filters?.metricName,
        resolved: resolvedParam,
        source_id: filters?.sourceId,
      })}`,
      (s) => ({
        anomalies: s.anomalies.anomalies.filter((a) => {
          if (filters?.sourceId && a.source_id !== filters.sourceId) return false;
          if (filters?.severity && a.severity !== filters.severity) return false;
          if (filters?.taskName && a.task_name !== filters.taskName) return false;
          if (filters?.metricName && a.metric_name !== filters.metricName) return false;
          if (filters?.resolved === "active" && a.resolved) return false;
          if (filters?.resolved === "resolved" && !a.resolved) return false;
          return true;
        }),
      })
    );
  },

  getDiagnostics: (category?: string, sourceId?: string) =>
    fetchWithSnapshot<{ diagnostics: DiagnosticItem[] }>(
      `/api/diagnostics${buildParams({ limit: 100, category, source_id: sourceId })}`,
      (s) => ({
        diagnostics: s.diagnostics.diagnostics.filter(
          (d) => (!sourceId || d.source_id === sourceId) && (!category || d.category === category)
        ),
      })
    ),

  getProcesses: (sourceId?: string) =>
    fetchWithSnapshot<{ processes: TelemetryEventRecord[]; threads: TelemetryEventRecord[] }>(
      `/api/processes${buildParams({ source_id: sourceId })}`,
      (s) => ({
        processes: s.processes.processes.filter((p) => !sourceId || p.source_id === sourceId),
        threads: s.processes.threads.filter((t) => !sourceId || t.source_id === sourceId),
      })
    ),

  getEvents: (filters?: {
    eventType?: string;
    severity?: string;
    search?: string;
    sourceId?: string;
  }) =>
    fetchWithSnapshot<{ events: TelemetryEventRecord[] }>(
      `/api/events${buildParams({
        limit: 300,
        event_type: filters?.eventType,
        severity: filters?.severity,
        search: filters?.search,
        source_id: filters?.sourceId,
      })}`,
      (s) => ({
        events: s.events.events.filter((ev) => {
          if (filters?.sourceId && ev.source_id !== filters.sourceId) return false;
          if (filters?.eventType && ev.event_type !== filters.eventType) return false;
          if (filters?.severity && ev.severity !== filters.severity) return false;
          if (filters?.search) {
            const q = filters.search.toLowerCase();
            const hay = `${ev.event_id} ${ev.task_name ?? ""} ${ev.event_type}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        }),
      })
    ),

  getConfig: () => fetchWithSnapshot<HostConfigPayload>("/api/config", (s) => s.config),

  updateConfig: (body: Record<string, unknown>) =>
    fetchJson<HostConfigPayload>("/api/config", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  getScenarios: () => fetchJson<{ scenarios: Record<string, string> }>("/api/simulator/scenarios"),

  runScenario: (scenario: string) =>
    fetchJson<{ scenario: string; events_accepted: number; gaps_triggered: number }>(
      `/api/simulator/run/${scenario}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reset_first: true }),
      }
    ),

  resetAll: () => fetchJson<{ status: string }>("/api/reset", { method: "POST" }),

  getBenchmark: () =>
    fetchWithSnapshot<QnxSnapshotBundle["benchmark"]>("/api/benchmark", (s) => s.benchmark),

  exportDiagnosticMarkdown: async (diagnosticId: string): Promise<string> => {
    try {
      const res = await fetch(
        `/api/diagnostics/${encodeURIComponent(diagnosticId)}/export?format=markdown`
      );
      const ct = res.headers.get("content-type") ?? "";
      if (res.ok && !ct.includes("text/html")) {
        return res.text();
      }
    } catch {
      // Fall back to captured QNX snapshot
    }
    const snap = await loadSnapshot();
    const diag = snap.diagnostics.diagnostics.find((d) => d.diagnostic_id === diagnosticId);
    if (!diag) throw new Error("Diagnostic not found");
    return [
      `# QNX NeuralGuard Incident Post-Mortem — \`${diag.task_name}\``,
      "",
      `- **Diagnostic ID:** \`${diag.diagnostic_id}\``,
      `- **Source:** \`${diag.source_id}\` (\`${diag.source_kind}\`)`,
      `- **Category:** \`${diag.category}\` · **Severity:** \`${diag.severity}\``,
      `- **Timestamp (monotonic ns):** \`${diag.created_at_ns}\``,
      "",
      "## Summary",
      diag.summary,
      "",
      "## Supporting Measurements",
      "```json",
      JSON.stringify(diag.measurements, null, 2),
      "```",
    ].join("\n");
  },

  generateDiagnosticBrief: async (diagnosticId: string, useLlm: boolean) => {
    try {
      return await fetchJson<{
        diagnostic_id: string;
        mode: string;
        advisory_only: boolean;
        reason?: string;
        brief: string;
      }>(`/api/diagnostics/${encodeURIComponent(diagnosticId)}/brief`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ use_llm: useLlm }),
      });
    } catch {
      const snap = await loadSnapshot();
      const diag = snap.diagnostics.diagnostics.find((d) => d.diagnostic_id === diagnosticId);
      if (!diag) throw new Error("Diagnostic not found");
      const topHyp = diag.hypotheses[0];
      return {
        diagnostic_id: diagnosticId,
        mode: "deterministic_fallback",
        advisory_only: true,
        reason: "Offline static QNX 8.0.0 snapshot; using deterministic evidence brief.",
        brief: `[Advisory Summary · Deterministic] ${diag.summary} Top unconfirmed hypothesis: #${topHyp?.rank ?? 1} ${topHyp?.title ?? "Inspect task contention"}.`,
      };
    }
  },

  exportTraceNdjson: async (): Promise<string> => {
    try {
      const res = await fetch("/api/traces/export?limit=1000");
      const ct = res.headers.get("content-type") ?? "";
      if (res.ok && !ct.includes("text/html")) {
        return res.text();
      }
    } catch {
      // Fall back to captured QNX snapshot
    }
    const snap = await loadSnapshot();
    const hostDerived = new Set(["deadline_violation", "anomaly_detected", "telemetry_interruption"]);
    return (
      snap.events.events
        .filter((e) => !hostDerived.has(e.event_type))
        .reverse()
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n"
    );
  },

  replayTraceNdjson: (ndjson: string) =>
    fetchJson<{ frames_total: number; events_accepted: number; events_rejected: number }>(
      "/api/traces/replay",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ndjson, reset_first: true }),
      }
    ),
};
