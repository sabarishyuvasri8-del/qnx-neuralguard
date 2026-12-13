import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { DeadlineGanttChart } from "../src/charts/DeadlineGanttChart";
import { ProvenanceBanner } from "../src/components/UiPrimitives";
import { AnomaliesPage } from "../src/pages/AnomaliesPage";
import { LandingPage } from "../src/pages/LandingPage";
import { OverviewPage } from "../src/pages/OverviewPage";
import type { AnomalyItem, TaskActivation } from "../src/types";
import { formatBytes, formatNsAsMs, formatNsAsUs, formatPercent } from "../src/utils/format";
import { pageFromPath, pathFromPage } from "../src/utils/routes";
import { filterByMonotonicWindow } from "../src/utils/timeWindow";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function renderToDom(element: React.ReactNode): { container: HTMLDivElement; unmount: () => void } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(element);
  });
  return {
    container,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe("NeuralGuard telemetry formatters", () => {
  it("explicitly formats null or undefined measurements as Unavailable", () => {
    expect(formatNsAsMs(null)).toBe("Unavailable");
    expect(formatNsAsUs(undefined)).toBe("Unavailable");
    expect(formatBytes(null)).toBe("Unavailable");
    expect(formatPercent(undefined)).toBe("Unavailable");
  });

  it("formats nanoseconds, bytes, and percentages deterministically", () => {
    expect(formatNsAsMs(5_800_000, 2)).toBe("5.80 ms");
    expect(formatNsAsUs(120_000)).toBe("120.0 µs");
    expect(formatBytes(26_214_400)).toBe("25.00 MiB");
    expect(formatPercent(22.5)).toBe("22.5%");
  });
});

describe("NeuralGuard time-window filtering", () => {
  it("filters monotonic items to trailing 1m relative to latest timestamp", () => {
    const items = [
      { id: 1, ts: 10_000_000_000 },
      { id: 2, ts: 120_000_000_000 },
      { id: 3, ts: 150_000_000_000 },
    ];
    const filtered = filterByMonotonicWindow(items, "1m", (i) => i.ts);
    expect(filtered.map((i) => i.id)).toEqual([2, 3]);
    expect(filterByMonotonicWindow(items, "all", (i) => i.ts)).toHaveLength(3);
  });
});

describe("NeuralGuard provenance, Gantt pagination, and filters", () => {
  it("shows TCP listening state without any demo buttons when idle", () => {
    const { container, unmount } = renderToDom(
      <ProvenanceBanner qnxConnected={false} primarySource={null} />
    );
    expect(container.textContent).toContain("Listening for QNX 8.0 target TCP stream on 127.0.0.1:9100");
    expect(container.textContent?.toLowerCase()).not.toContain("demo");
    expect(container.querySelectorAll("button").length).toBe(0);
    unmount();
  });

  it("displays captured QNX 8.0 provenance when qnx_target telemetry is stored", () => {
    const { container, unmount } = renderToDom(
      <ProvenanceBanner
        qnxConnected={false}
        primarySource={{
          source_id: "qnx8-qemu-01",
          source_kind: "qnx_target",
          target_os: "QNX",
          target_arch: "QEMU_virt",
          qnx_version: "8.0.0",
          clock_source: "CLOCK_MONOTONIC",
          status: "interrupted",
          first_seen_utc: 1,
          last_seen_utc: 2,
          last_monotonic_ns: 1000,
          last_sequence_num: 331,
          events_received: 331,
          duplicate_events: 0,
          out_of_order_events: 0,
          clock_errors: 0,
          sequence_gaps: 0,
          agent_cpu_percent: null,
          agent_rss_bytes: null,
          ring_buffer_occupancy: 1,
          dropped_events: 0,
        }}
      />
    );
    expect(container.textContent).toContain("QNX 8.0 target telemetry loaded");
    expect(container.textContent).toContain("qnx8-qemu-01");
    unmount();
  });

  it("displays active QNX badge when qnx_target stream is live", () => {
    const { container, unmount } = renderToDom(
      <ProvenanceBanner qnxConnected={true} />
    );
    expect(container.textContent).toContain("QNX 8.0 target telemetry active");
    unmount();
  });

  it("renders Unavailable explicitly when QNX CPU and memory are null", () => {
    const { container, unmount } = renderToDom(
      <OverviewPage
        overview={{
          host_status: "online",
          target_connected: false,
          qnx_target_connected: false,
          demo_mode_active: false,
          sources: [],
          primary_source: {
            source_id: "qnx8-qemu-01",
            source_kind: "qnx_target",
            target_os: "QNX",
            target_arch: "QEMU_virt",
            qnx_version: "8.0.0",
            clock_source: "CLOCK_MONOTONIC",
            status: "interrupted",
            first_seen_utc: 1,
            last_seen_utc: 2,
            last_monotonic_ns: 10_000_000_000,
            last_sequence_num: 50,
            events_received: 50,
            duplicate_events: 0,
            out_of_order_events: 0,
            clock_errors: 0,
            sequence_gaps: 0,
            agent_cpu_percent: null,
            agent_rss_bytes: null,
            ring_buffer_occupancy: 1,
            dropped_events: 0,
          },
          cpu_utilization_percent: null,
          memory_utilization_bytes: null,
          active_monitored_tasks: 0,
          total_deadline_violations: 0,
          total_execution_overruns: 0,
          active_anomalies: 0,
          total_anomalies: 0,
          diagnostics_count: 0,
          quarantined_frames: 0,
          collector_metrics: {},
        }}
        tasks={[]}
        onReset={() => { }}
      />
    );
    expect(container.textContent).toContain("Unavailable");
    expect(container.textContent).toContain("QNX captured");
    expect(container.textContent?.toLowerCase()).not.toContain("demo");
    unmount();
  });

  it("paginates DeadlineGanttChart across more than 24 activations", () => {
    const acts: TaskActivation[] = Array.from({ length: 30 }, (_, idx) => ({
      id: idx + 1,
      source_id: "sim-a",
      source_kind: "synthetic",
      task_name: "sensor_pipeline",
      process_id: 1,
      thread_id: 1,
      event_id: `ev-${idx}`,
      activation_id: idx,
      valid: true,
      error_reason: null,
      release_ns: (idx + 1) * 10_000_000,
      start_ns: (idx + 1) * 10_000_000 + 100_000,
      completion_ns: (idx + 1) * 10_000_000 + 2_100_000,
      period_ns: 10_000_000,
      nominal_release_ns: (idx + 1) * 10_000_000,
      relative_deadline_ns: 4_000_000,
      execution_budget_ns: 3_200_000,
      scheduling_latency_ns: 100_000,
      execution_duration_ns: 2_000_000,
      cpu_time_ns: 1_950_000,
      preemption_overhead_ns: 50_000,
      response_time_ns: 2_100_000,
      release_jitter_ns: 0,
      abs_release_jitter_ns: 0,
      inter_release_error_ns: 0,
      absolute_deadline_ns: (idx + 1) * 10_000_000 + 4_000_000,
      slack_ns: 1_900_000,
      deadline_met: true,
      deadline_overrun_ns: 0,
      execution_overrun: false,
      execution_budget_overrun_ns: 0,
      consecutive_misses: 0,
      priority: 24,
      sched_policy: "SCHED_FIFO",
      cpu_core: 0,
    }));

    const { container, unmount } = renderToDom(
      <DeadlineGanttChart activations={acts} selectedId={null} onSelect={() => { }} />
    );
    expect(container.textContent).toContain("Showing activations 7–30 of 30");

    const olderBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Older"
    );
    expect(olderBtn).toBeDefined();
    act(() => {
      olderBtn!.click();
    });
    expect(container.textContent).toContain("Showing activations 1–24 of 30");
    unmount();
  });

  it("propagates metric_name filter in AnomaliesPage", () => {
    const onFilterChange = vi.fn();
    const item: AnomalyItem = {
      anomaly_id: "anom-1",
      detected_at_ns: 10_000_000_000,
      received_utc: 1,
      source_id: "sim-b",
      source_kind: "synthetic",
      process_id: 1,
      thread_id: 1,
      task_name: "sensor_pipeline",
      metric_name: "execution_duration_ns",
      observed_value: 5_800_000,
      expected_baseline: 2_100_000,
      deviation_magnitude: 3_700_000,
      unit: "ns",
      severity: "critical",
      algorithm: "rolling_zscore",
      confidence: 0.98,
      evidence: {},
      supporting_event_ids: ["ev-1"],
      investigation_steps: ["Check workload"],
      resolved: false,
      resolved_at_ns: null,
    };

    const { container, unmount } = renderToDom(
      <AnomaliesPage anomalies={[item]} onFilterChange={onFilterChange} />
    );
    const metricSelect = container.querySelector('select[aria-label="Metric filter"]') as HTMLSelectElement;
    expect(metricSelect).not.toBeNull();
    act(() => {
      metricSelect.value = "memory_rss_bytes";
      metricSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(onFilterChange).toHaveBeenCalledWith({
      severity: "",
      taskName: "",
      metricName: "memory_rss_bytes",
      resolved: "",
    });
    unmount();
  });

  it("updates interactive deadline sandbox state and triggers navigation on LandingPage", () => {
    const onNavigate = vi.fn();
    const { container, unmount } = renderToDom(
      <LandingPage
        overview={null}
        tasks={[]}
        activations={[]}
        resolvedTheme="dark"
        onToggleTheme={() => {}}
        onNavigate={onNavigate}
      />
    );

    expect(container.textContent).toContain("Within deadline");
    expect(container.textContent).toContain("Live Target Proof & Raw Frame Ledger");
    expect(container.textContent).toContain("Explicit Unavailable Honesty");
    expect(container.textContent).toContain("Download Raw Trace (.ndjson)");
    expect(container.textContent?.toLowerCase()).not.toContain("demo");

    const missPreset = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Deadline miss (5.8 ms)")
    );
    expect(missPreset).toBeDefined();
    act(() => {
      missPreset!.click();
    });
    expect(container.textContent).toContain("Confirmed deadline miss");

    const openBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Open Observatory")
    );
    expect(openBtn).toBeDefined();
    act(() => {
      openBtn!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("overview");
    unmount();
  });

  it("maps every section to a distinct URL sector for browser Back navigation", () => {
    const pages = [
      "landing",
      "overview",
      "performance",
      "observatory",
      "timeline",
      "anomalies",
      "diagnostics",
      "processes",
      "config",
    ] as const;
    const paths = pages.map((p) => pathFromPage(p));
    expect(new Set(paths).size).toBe(pages.length);
    for (const p of pages) {
      expect(pageFromPath(pathFromPage(p))).toBe(p);
    }
    expect(pageFromPath("/observatory/")).toBe("observatory");
    expect(pageFromPath("/unknown")).toBe("landing");
  });
});
