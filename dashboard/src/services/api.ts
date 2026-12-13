import type {
  AnomalyItem,
  DiagnosticItem,
  HostConfigPayload,
  OverviewResponse,
  TaskActivation,
  TaskSummary,
  TelemetryEventRecord,
} from "../types";

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`HTTP ${res.status}: ${detail}`);
  }
  return (await res.json()) as T;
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
  getOverview: (sourceId?: string) =>
    fetchJson<OverviewResponse>(`/api/overview${buildParams({ source_id: sourceId })}`),

  getTasks: (sourceId?: string) =>
    fetchJson<{ tasks: TaskSummary[] }>(`/api/tasks${buildParams({ source_id: sourceId })}`),

  getActivations: (taskName?: string, limit = 400, sourceId?: string) =>
    fetchJson<{ activations: TaskActivation[] }>(
      `/api/activations${buildParams({ limit, task_name: taskName, source_id: sourceId })}`
    ),

  getTimeSeries: (limit = 300, sourceId?: string) =>
    fetchJson<{ cpu: TelemetryEventRecord[]; memory: TelemetryEventRecord[] }>(
      `/api/timeseries${buildParams({ limit, source_id: sourceId })}`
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
    return fetchJson<{ anomalies: AnomalyItem[] }>(
      `/api/anomalies${buildParams({
        limit: 200,
        severity: filters?.severity,
        task_name: filters?.taskName,
        metric_name: filters?.metricName,
        resolved: resolvedParam,
        source_id: filters?.sourceId,
      })}`
    );
  },

  getDiagnostics: (category?: string, sourceId?: string) =>
    fetchJson<{ diagnostics: DiagnosticItem[] }>(
      `/api/diagnostics${buildParams({ limit: 100, category, source_id: sourceId })}`
    ),

  getProcesses: (sourceId?: string) =>
    fetchJson<{ processes: TelemetryEventRecord[]; threads: TelemetryEventRecord[] }>(
      `/api/processes${buildParams({ source_id: sourceId })}`
    ),

  getEvents: (filters?: {
    eventType?: string;
    severity?: string;
    search?: string;
    sourceId?: string;
  }) =>
    fetchJson<{ events: TelemetryEventRecord[] }>(
      `/api/events${buildParams({
        limit: 300,
        event_type: filters?.eventType,
        severity: filters?.severity,
        search: filters?.search,
        source_id: filters?.sourceId,
      })}`
    ),

  getConfig: () => fetchJson<HostConfigPayload>("/api/config"),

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
    fetchJson<{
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
    }>("/api/benchmark"),

  exportDiagnosticMarkdown: async (diagnosticId: string): Promise<string> => {
    const res = await fetch(`/api/diagnostics/${encodeURIComponent(diagnosticId)}/export?format=markdown`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  },

  generateDiagnosticBrief: (diagnosticId: string, useLlm: boolean) =>
    fetchJson<{
      diagnostic_id: string;
      mode: string;
      advisory_only: boolean;
      reason?: string;
      brief: string;
    }>(`/api/diagnostics/${encodeURIComponent(diagnosticId)}/brief`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ use_llm: useLlm }),
    }),

  exportTraceNdjson: async (): Promise<string> => {
    const res = await fetch("/api/traces/export?limit=1000");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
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
