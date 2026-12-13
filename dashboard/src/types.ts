export type SourceKind = "qnx_target" | "synthetic";
export type Severity = "info" | "warning" | "anomaly" | "critical";

export interface SourceInfo {
  source_id: string;
  source_kind: SourceKind;
  target_os: string | null;
  target_arch: string | null;
  qnx_version: string | null;
  clock_source: string | null;
  status: string;
  first_seen_utc: number;
  last_seen_utc: number;
  last_monotonic_ns: number;
  last_sequence_num: number | null;
  events_received: number;
  duplicate_events: number;
  out_of_order_events: number;
  clock_errors: number;
  sequence_gaps: number;
  agent_cpu_percent: number | null;
  agent_rss_bytes: number | null;
  ring_buffer_occupancy: number | null;
  dropped_events: number | null;
}

export interface OverviewResponse {
  host_status: string;
  target_connected: boolean;
  qnx_target_connected: boolean;
  demo_mode_active: boolean;
  sources: SourceInfo[];
  primary_source: Partial<SourceInfo> | null;
  cpu_utilization_percent: number | null;
  memory_utilization_bytes: number | null;
  active_monitored_tasks: number;
  total_deadline_violations: number;
  total_execution_overruns: number;
  active_anomalies: number;
  total_anomalies: number;
  diagnostics_count: number;
  quarantined_frames: number;
  collector_metrics: Record<string, number>;
}

export interface TaskSummary {
  source_id: string;
  source_kind: SourceKind;
  task_name: string;
  process_id: number;
  thread_id: number;
  total_activations: number;
  valid_activations: number;
  invalid_clock_samples: number;
  missed_deadlines: number;
  execution_overruns: number;
  current_consecutive_misses: number;
  max_consecutive_misses: number;
  miss_rate: number;
  recent_miss_rate: number;
  expected_period_ns: number | null;
  relative_deadline_ns: number;
  execution_budget_ns: number | null;
  avg_execution_ns: number;
  max_execution_ns: number;
  min_execution_ns: number;
  std_execution_ns: number;
  p95_execution_ns: number;
  p99_execution_ns: number;
  avg_response_ns: number;
  max_response_ns: number;
  p95_response_ns: number;
  avg_scheduling_latency_ns: number;
  max_scheduling_latency_ns: number;
  avg_abs_release_jitter_ns: number | null;
  max_abs_release_jitter_ns: number | null;
  last_release_ns: number | null;
  last_deadline_met: boolean | null;
  last_slack_ns: number | null;
  priority: number | null;
  sched_policy: string | null;
}

export interface TaskActivation {
  id: number;
  source_id: string;
  source_kind: SourceKind;
  task_name: string;
  process_id: number;
  thread_id: number;
  event_id: string;
  activation_id: number;
  valid: boolean;
  error_reason: string | null;
  release_ns: number;
  start_ns: number;
  completion_ns: number;
  period_ns: number | null;
  nominal_release_ns: number | null;
  relative_deadline_ns: number;
  execution_budget_ns: number | null;
  scheduling_latency_ns: number | null;
  execution_duration_ns: number | null;
  cpu_time_ns: number | null;
  preemption_overhead_ns: number | null;
  response_time_ns: number | null;
  release_jitter_ns: number | null;
  abs_release_jitter_ns: number | null;
  inter_release_error_ns: number | null;
  absolute_deadline_ns: number | null;
  slack_ns: number | null;
  deadline_met: boolean | null;
  deadline_overrun_ns: number;
  execution_overrun: boolean;
  execution_budget_overrun_ns: number;
  consecutive_misses: number;
  priority: number | null;
  sched_policy: string | null;
  cpu_core: number | null;
}

export interface AnomalyItem {
  anomaly_id: string;
  detected_at_ns: number;
  received_utc: number;
  source_id: string;
  source_kind: SourceKind;
  process_id: number;
  thread_id: number;
  task_name: string;
  metric_name: string;
  observed_value: number;
  expected_baseline: number;
  deviation_magnitude: number;
  unit: string;
  severity: Severity;
  algorithm: string;
  confidence: number;
  evidence: Record<string, unknown>;
  supporting_event_ids: string[];
  investigation_steps: string[];
  resolved: boolean;
  resolved_at_ns: number | null;
}

export interface DiagnosticHypothesis {
  rank: number;
  title: string;
  likelihood: string;
  rationale: string;
  supporting_metrics: Record<string, unknown>;
  verification_steps: string[];
  confirmed_root_cause: boolean;
}

export interface DiagnosticItem {
  diagnostic_id: string;
  created_at_ns: number;
  source_id: string;
  source_kind: SourceKind;
  task_name: string;
  process_id: number;
  thread_id: number;
  category: string;
  severity: Severity;
  summary: string;
  measurements: Record<string, unknown>;
  historical_comparison: Record<string, unknown>;
  hypotheses: DiagnosticHypothesis[];
  uncertainty_notes: string[];
  recommended_steps: string[];
  supporting_event_ids: string[];
  diagnostic_mode: string;
}

export interface TelemetryEventRecord {
  id: number;
  schema_version: string;
  event_id: string;
  sequence_num: number | null;
  timestamp_monotonic_ns: number;
  received_utc: number;
  source_id: string;
  source_kind: SourceKind;
  process_id: number;
  thread_id: number;
  event_type: string;
  task_name: string;
  measurement: number | null;
  measurement_unit: string;
  severity: Severity;
  out_of_order: boolean;
  metadata: Record<string, unknown>;
}

export interface HostConfigPayload {
  host_only: boolean;
  note: string;
  db_path: string;
  ingest_host: string;
  ingest_port: number;
  auth_enabled: boolean;
  diagnostic_mode: string;
  retention_max_events: number;
  thresholds: {
    warmup_samples: number;
    rolling_window: number;
    zscore_warning: number;
    zscore_critical: number;
    mad_warning: number;
    mad_critical: number;
    ewma_alpha: number;
    ewma_drift_z: number;
    min_relative_change: number;
    consecutive_miss_critical: number;
    miss_rate_window: number;
    miss_rate_warning: number;
    memory_growth_window: number;
    memory_growth_min_bytes_per_sec: number;
    memory_growth_min_r2: number;
    telemetry_gap_timeout_sec: number;
    enable_isolation_forest: boolean;
  };
  task_overrides: Record<string, { relative_deadline_ns: number | null; execution_budget_ns: number | null }>;
}

export type PageId =
  | "landing"
  | "overview"
  | "performance"
  | "observatory"
  | "anomalies"
  | "diagnostics"
  | "processes"
  | "timeline"
  | "config";
