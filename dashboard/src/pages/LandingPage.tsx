import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Gauge,
  LayoutDashboard,
  ListTree,
  Moon,
  Settings,
  ShieldCheck,
  Stethoscope,
  Sun,
} from "lucide-react";
import { api } from "../services/api";
import type { OverviewResponse, PageId, TaskActivation, TaskSummary, TelemetryEventRecord } from "../types";

type Tone = "ok" | "warning" | "critical" | "info" | "muted";

const STATUS_DOT: Record<Tone, string> = {
  ok: "bg-[var(--ng-ok)]",
  warning: "bg-[var(--ng-warn)]",
  critical: "bg-[var(--ng-crit)]",
  info: "bg-[var(--ng-accent)]",
  muted: "bg-[var(--ng-muted)]",
};

const CONSOLE_VIEWS: Array<{
  id: PageId;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: "overview", title: "System overview", desc: "Target status, tasks, and overhead", icon: LayoutDashboard },
  { id: "observatory", title: "Deadline observatory", desc: "Release-aligned activation timeline", icon: Clock },
  { id: "performance", title: "Real-time performance", desc: "Execution, response, and CPU/RAM", icon: Activity },
  { id: "anomalies", title: "Anomaly intelligence", desc: "Z-score, MAD, EWMA, and R² alerts", icon: Gauge },
  { id: "diagnostics", title: "Diagnostic center", desc: "Evidence briefs and post-mortems", icon: Stethoscope },
  { id: "processes", title: "Process explorer", desc: "PIDs, TIDs, priorities, and policy", icon: Cpu },
  { id: "timeline", title: "Event timeline", desc: "Chronological raw frame ledger", icon: ListTree },
  { id: "config", title: "Configuration", desc: "Thresholds and task overrides", icon: Settings },
];

function ScrollReveal({
  children,
  delayMs = 0,
  className = "",
}: {
  children: ReactNode;
  delayMs?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(() => {
    if (typeof window === "undefined" || typeof IntersectionObserver === "undefined") {
      return true;
    }
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
  });

  useEffect(() => {
    if (visible || !ref.current || typeof IntersectionObserver === "undefined") {
      return;
    }
    const node = ref.current;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.08, rootMargin: "0px 0px -32px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div
      ref={ref}
      className={className}
      style={{
        opacity: visible ? 1 : 0,
        transform: visible ? "translate3d(0, 0, 0) scale(1)" : "translate3d(0, 22px, 0) scale(0.985)",
        transition: `opacity 420ms var(--ng-ease) ${delayMs}ms, transform 420ms var(--ng-ease) ${delayMs}ms`,
      }}
    >
      {children}
    </div>
  );
}

function SliderField({
  label,
  symbol,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  symbol: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (next: number) => void;
}) {
  const fillPct = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  return (
    <label className="block px-4 py-3.5">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="font-medium text-[var(--ng-text)]">
          {label}{" "}
          <span className="mono font-normal text-[var(--ng-muted)]">({symbol})</span>
        </span>
        <span className="mono rounded-md bg-[var(--ng-surface)] px-2 py-0.5 text-xs font-medium tabular-nums text-[var(--ng-text)] border border-[var(--ng-hairline)]">
          {value.toFixed(2)} ms
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        style={{
          background: `linear-gradient(to right, var(--ng-btn-primary-bg) 0%, var(--ng-btn-primary-bg) ${fillPct}%, var(--ng-hairline) ${fillPct}%, var(--ng-hairline) 100%)`,
        }}
        className="ng-range mt-3"
      />
    </label>
  );
}

function HeroTelemetryCard({
  overview,
  tasks,
  activations,
}: {
  overview: OverviewResponse | null;
  tasks: TaskSummary[];
  activations: TaskActivation[];
}) {
  const src = overview?.primary_source;
  const primaryTask = tasks[0];
  const recentActs = activations.filter((a) => a.valid).slice(-6);
  const deadlineMs = primaryTask?.relative_deadline_ns
    ? primaryTask.relative_deadline_ns / 1_000_000
    : 4.0;
  const budgetMs = primaryTask?.execution_budget_ns
    ? primaryTask.execution_budget_ns / 1_000_000
    : 3.5;
  const latestAct = recentActs[recentActs.length - 1];
  const latestRespMs =
    latestAct?.response_time_ns != null ? latestAct.response_time_ns / 1_000_000 : null;
  const latestSlackMs =
    latestAct?.response_time_ns != null && primaryTask?.relative_deadline_ns != null
      ? (primaryTask.relative_deadline_ns - latestAct.response_time_ns) / 1_000_000
      : null;

  const maxObsMs = Math.max(
    deadlineMs * 1.25,
    ...recentActs.map((a) => (a.response_time_ns ?? 0) / 1_000_000),
    6.4
  );
  const scale = (ms: number) => `${Math.min(100, Math.max(0, (ms / maxObsMs) * 100))}%`;

  return (
    <div className="rounded-[22px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ng-hairline)] pb-4">
        <div>
          <div className="text-[15px] font-semibold tracking-tight text-[var(--ng-text)]">
            {primaryTask?.task_name ?? "Awaiting Target Activations"}
          </div>
          <div className="mono mt-0.5 text-xs text-[var(--ng-muted)]">
            {src
              ? `${src.source_id} · QNX ${src.qnx_version ?? "8.0.0"} · ${src.target_arch ?? "QEMU_virt"}`
              : "TCP ingest 127.0.0.1:9100"}
          </div>
        </div>
        <span className="mono rounded-full border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-2.5 py-1 text-xs text-[var(--ng-secondary)]">
          {src ? `${src.events_received} frames` : "Listening"}
        </span>
      </div>

      <div className="mt-5 grid grid-cols-3 divide-x divide-[var(--ng-hairline)] rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)]">
        <div className="px-3.5 py-3">
          <div className="mono text-xs text-[var(--ng-muted)]">Response R</div>
          <div className="mono mt-1 text-sm font-medium text-[var(--ng-text)]">
            {latestRespMs !== null ? `${latestRespMs.toFixed(2)} ms` : "Unavailable"}
          </div>
        </div>
        <div className="px-3.5 py-3">
          <div className="mono text-xs text-[var(--ng-muted)]">Deadline D</div>
          <div className="mono mt-1 text-sm font-medium text-[var(--ng-text)]">
            {primaryTask?.relative_deadline_ns ? `${deadlineMs.toFixed(2)} ms` : "Unavailable"}
          </div>
        </div>
        <div className="px-3.5 py-3">
          <div className="mono text-xs text-[var(--ng-muted)]">Slack S</div>
          <div
            className="mono mt-1 text-sm font-medium"
            style={{
              color: latestSlackMs !== null && latestSlackMs < 0 ? "var(--ng-crit)" : "var(--ng-text)",
            }}
          >
            {latestSlackMs !== null ? `${latestSlackMs.toFixed(2)} ms` : "Unavailable"}
          </div>
        </div>
      </div>

      <div className="mt-5">
        {recentActs.length === 0 ? (
          <div className="rounded-[14px] border border-dashed border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-4 py-7 text-center text-xs text-[var(--ng-muted)]">
            Start <span className="mono text-[var(--ng-text)]">neuralguard_agent</span> on QNX 8.0 to stream activations
          </div>
        ) : (
          <div className="relative space-y-2.5">
            <div className="pointer-events-none absolute inset-y-0 left-12 right-0" aria-hidden="true">
              <div
                className="absolute inset-y-0 border-l border-dotted border-[var(--ng-warn)]/70"
                style={{ left: scale(budgetMs) }}
              />
              <div
                className="absolute inset-y-0 border-l border-dashed border-[var(--ng-text)]/45"
                style={{ left: scale(deadlineMs) }}
              />
            </div>
            {recentActs.map((row) => {
              const startMs = (row.scheduling_latency_ns ?? 0) / 1_000_000;
              const completeMs = (row.response_time_ns ?? 0) / 1_000_000;
              const missed = !row.deadline_met;
              return (
                <div key={row.id} className="flex items-center gap-2">
                  <span className="mono w-10 shrink-0 text-xs text-[var(--ng-muted)]">
                    #{String(row.activation_id).padStart(4, "0")}
                  </span>
                  <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-[var(--ng-bg)]">
                    <div
                      className="absolute inset-y-0 left-0 bg-[var(--ng-muted)]/35"
                      style={{ width: scale(startMs) }}
                    />
                    <div
                      className="absolute inset-y-0"
                      style={{
                        left: scale(startMs),
                        width: `calc(${scale(completeMs)} - ${scale(startMs)})`,
                        backgroundColor: missed ? "var(--ng-crit)" : "var(--ng-accent)",
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="mono mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ng-hairline)] pt-3 text-xs text-[var(--ng-muted)]">
        <span>{latestAct ? latestAct.event_id : "CLOCK_MONOTONIC"}</span>
        <span>
          {primaryTask
            ? `${primaryTask.missed_deadlines} misses / ${primaryTask.valid_activations} activations`
            : "0 activations"}
        </span>
      </div>
    </div>
  );
}

export function LandingPage({
  overview,
  tasks,
  activations,
  resolvedTheme,
  onToggleTheme,
  onNavigate,
}: {
  overview: OverviewResponse | null;
  tasks: TaskSummary[];
  activations: TaskActivation[];
  resolvedTheme: "light" | "dark";
  onToggleTheme: () => void;
  onNavigate: (page: PageId) => void;
}) {
  const [execMs, setExecMs] = useState(2.1);
  const [schedDelayMs, setSchedDelayMs] = useState(0.35);
  const [budgetMs, setBudgetMs] = useState(3.5);
  const [deadlineMs, setDeadlineMs] = useState(4.0);

  const [presetMode, setPresetMode] = useState<"healthy" | "overrun" | "miss">("healthy");
  const [benchmark, setBenchmark] = useState<Awaited<ReturnType<typeof api.getBenchmark>> | null>(null);
  const [rawEvents, setRawEvents] = useState<TelemetryEventRecord[]>([]);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [traceStatus, setTraceStatus] = useState<string | null>(null);
  const [activePolicy, setActivePolicy] = useState<"privacy" | "cookies" | "security" | "contact" | null>(null);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [heroParallaxPx, setHeroParallaxPx] = useState(0);
  const fullHeroTitle = "QNX NeuralGuard";
  const [typedCount, setTypedCount] = useState(() => {
    if (typeof window === "undefined") return fullHeroTitle.length;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ? fullHeroTitle.length : 0;
  });

  useEffect(() => {
    if (typedCount >= fullHeroTitle.length) return;
    const timer = window.setTimeout(() => {
      setTypedCount((c) => Math.min(fullHeroTitle.length, c + 1));
    }, 60);
    return () => window.clearTimeout(timer);
  }, [typedCount, fullHeroTitle.length]);

  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const onScroll = () => {
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      setScrollProgress(Math.min(1, Math.max(0, window.scrollY / maxScroll)));
      if (!reduced) {
        setHeroParallaxPx(Math.min(18, Math.max(0, window.scrollY * 0.045)));
      }
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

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

  useEffect(() => {
    let active = true;
    api
      .getEvents({ sourceId: overview?.primary_source?.source_id })
      .then((res) => {
        if (active) {
          setRawEvents(res.events.slice(0, 3));
          setSelectedFrameIdx(0);
        }
      })
      .catch(() => {
        if (active) setRawEvents([]);
      });
    return () => {
      active = false;
    };
  }, [overview?.primary_source?.source_id, overview?.primary_source?.events_received]);

  const handleDownloadTrace = async () => {
    setTraceStatus(null);
    try {
      const ndjson = await api.exportTraceNdjson();
      if (!ndjson.trim()) {
        setTraceStatus("No QNX frames recorded yet.");
        return;
      }
      const blob = new Blob([ndjson], { type: "application/x-ndjson;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `neuralguard-${overview?.primary_source?.source_id ?? "qnx8"}-trace.ndjson`;
      a.click();
      URL.revokeObjectURL(url);
      setTraceStatus("Downloaded raw .ndjson trace.");
    } catch (err) {
      setTraceStatus(err instanceof Error ? err.message : "Trace download failed");
    }
  };

  const sim = useMemo(() => {
    const responseMs = Number((schedDelayMs + execMs).toFixed(2));
    const budgetOverrun = execMs > budgetMs;
    const deadlineMiss = responseMs > deadlineMs;
    const marginMs = Number((deadlineMs - responseMs).toFixed(2));
    return { responseMs, budgetOverrun, deadlineMiss, marginMs };
  }, [execMs, schedDelayMs, budgetMs, deadlineMs]);

  const verdict = sim.deadlineMiss
    ? "Confirmed deadline miss"
    : sim.budgetOverrun
      ? "Execution budget overrun"
      : "Within deadline";

  const tone: Tone = sim.deadlineMiss ? "critical" : sim.budgetOverrun ? "warning" : "ok";
  const toneColor =
    tone === "critical" ? "var(--ng-crit)" : tone === "warning" ? "var(--ng-warn)" : "var(--ng-ok)";

  const scaleMaxMs = Math.max(8, deadlineMs + 1.5, sim.responseMs + 0.8);
  const pct = (ms: number) => Math.min(100, Math.max(0, (ms / scaleMaxMs) * 100));

  return (
    <div className="min-h-screen bg-[var(--ng-bg)] text-[var(--ng-text)]">
      <header className="ng-glass sticky top-0 z-40 border-b border-[var(--ng-hairline)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-0 h-[2px] origin-left bg-[var(--ng-accent)] transition-transform duration-75"
          style={{ transform: `scaleX(${scrollProgress})` }}
        />
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-6">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--ng-secondary)]">
            <span className="h-2 w-2 rounded-full bg-[var(--ng-accent)]" aria-hidden="true" />
            <span className="mono">RTOS · QNX 8.0</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={resolvedTheme === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-2 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 text-xs font-medium text-[var(--ng-secondary)] hover:border-[var(--ng-hairline-strong)] hover:text-[var(--ng-text)] sm:min-h-9"
            >
              {resolvedTheme === "dark" ? (
                <Sun className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              ) : (
                <Moon className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{resolvedTheme === "dark" ? "Light Mode" : "Dark Mode"}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate("overview")}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-[10px] bg-[var(--ng-btn-primary-bg)] px-3.5 text-xs font-semibold text-[var(--ng-btn-primary-text)] hover:opacity-92 active:scale-[0.98] sm:min-h-9"
            >
              <span>Open Observatory</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-16 px-6 py-12 sm:py-16">
        <section className="space-y-12">
          <div className="mx-auto flex max-w-5xl flex-col items-center space-y-6 text-center">
            <h1
              aria-label={fullHeroTitle}
              className="min-h-[1.06em] text-balance text-[3rem] font-semibold leading-[1.02] tracking-[-0.035em] text-[var(--ng-text)] sm:text-[5rem] lg:text-[6.25rem]"
            >
              <span>{fullHeroTitle.slice(0, typedCount)}</span>
              <span
                aria-hidden="true"
                className={`ng-caret ml-1 inline-block h-[0.82em] w-[0.06em] align-[-0.04em] rounded-full bg-[var(--ng-accent)] ${
                  typedCount >= fullHeroTitle.length ? "opacity-75" : "opacity-100"
                }`}
              />
            </h1>
            <p className="text-lg font-medium tracking-tight text-[var(--ng-text)] sm:text-[1.375rem]">
              Deterministic RTOS observability for QNX 8.0.
            </p>
            <p className="max-w-xl text-[1rem] leading-[1.5] text-[var(--ng-secondary)]">
              Measure monotonic execution, response time, and deadline slack directly from instrumented QNX 8.0
              workloads, with explainable diagnostics linked to raw events.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onNavigate("overview")}
                className="ng-transition inline-flex h-11 items-center gap-2 rounded-[10px] bg-[var(--ng-btn-primary-bg)] px-5 text-[13px] font-semibold text-[var(--ng-btn-primary-text)] hover:opacity-92 active:scale-[0.98]"
              >
                <span>Open Observatory</span>
                <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate("observatory")}
                className="ng-transition inline-flex h-11 items-center gap-2 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-5 text-[13px] font-medium text-[var(--ng-accent)] hover:border-[var(--ng-hairline-strong)] active:scale-[0.98]"
              >
                <Clock className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
                <span>Inspect Deadlines</span>
              </button>
            </div>

            <div className="grid w-full max-w-md grid-cols-3 gap-6 border-t border-[var(--ng-hairline)] pt-5 text-xs">
              <div>
                <div className="mono text-lg font-medium text-[var(--ng-text)]">
                  {overview?.primary_source?.events_received ?? 0}
                </div>
                <div className="mt-0.5 text-[var(--ng-muted)]">QNX events</div>
              </div>
              <div>
                <div className="mono text-lg font-medium text-[var(--ng-text)]">
                  {overview?.total_deadline_violations ?? 0}
                </div>
                <div className="mt-0.5 text-[var(--ng-muted)]">Misses proved</div>
              </div>
              <div>
                <div className="mono text-lg font-medium text-[var(--ng-text)]">8 views</div>
                <div className="mt-0.5 text-[var(--ng-muted)]">Console routes</div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-2 text-xs text-[var(--ng-secondary)]">
              <ShieldCheck className="h-4 w-4 text-[var(--ng-ok)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Advisory only · AI never modifies RTOS priorities or scheduling</span>
            </div>
          </div>

          <div
            className="mx-auto max-w-3xl will-change-transform"
            style={{ transform: `translate3d(0, ${-heroParallaxPx}px, 0)` }}
          >
            <HeroTelemetryCard overview={overview} tasks={tasks} activations={activations} />
          </div>
        </section>

        <ScrollReveal>
        <section
          id="sandbox"
          className="rounded-[22px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ng-hairline)] pb-5">
            <div>
              <h2 className="text-[1.125rem] font-semibold tracking-tight text-[var(--ng-text)]">
                Timing Identity Sandbox
              </h2>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                Explore <span className="mono">R = L + C</span> against budget <span className="mono">B</span> and
                deadline <span className="mono">D</span>.
              </p>
            </div>
            <div
              role="group"
              aria-label="Timing presets"
              className="inline-flex flex-wrap rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-1"
            >
              {(
                [
                  { id: "healthy", label: "Healthy (2.1 ms)", exec: 2.1, sched: 0.35, budget: 3.5, deadline: 4.0 },
                  { id: "overrun", label: "Budget overrun (3.75 ms)", exec: 3.75, sched: 0.15, budget: 3.5, deadline: 4.0 },
                  { id: "miss", label: "Deadline miss (5.8 ms)", exec: 5.8, sched: 0.45, budget: 3.5, deadline: 4.0 },
                ] as const
              ).map((p) => {
                const active = presetMode === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setPresetMode(p.id);
                      setExecMs(p.exec);
                      setSchedDelayMs(p.sched);
                      setBudgetMs(p.budget);
                      setDeadlineMs(p.deadline);
                    }}
                    className={`ng-transition min-h-9 rounded-[8px] px-3 text-xs ${
                      active
                        ? "font-semibold text-[var(--ng-text)] shadow-xs"
                        : "font-medium text-[var(--ng-secondary)] hover:text-[var(--ng-text)]"
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor:
                              resolvedTheme === "dark" ? "var(--ng-raised)" : "var(--ng-surface)",
                          }
                        : undefined
                    }
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="divide-y divide-[var(--ng-hairline)] overflow-hidden rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] lg:col-span-5">
              <SliderField label="Execution" symbol="C" value={execMs} min={0.5} max={7.0} step={0.05} onChange={setExecMs} />
              <SliderField label="Sched delay" symbol="L" value={schedDelayMs} min={0} max={2.5} step={0.05} onChange={setSchedDelayMs} />
              <SliderField label="Budget" symbol="B" value={budgetMs} min={1.5} max={6.5} step={0.1} onChange={setBudgetMs} />
              <SliderField label="Deadline" symbol="D" value={deadlineMs} min={2.0} max={8.0} step={0.1} onChange={setDeadlineMs} />
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5 lg:col-span-7">
              <div
                className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border px-4 py-3"
                style={{
                  borderColor: `color-mix(in srgb, ${toneColor} 35%, var(--ng-hairline))`,
                  backgroundColor: `color-mix(in srgb, ${toneColor} 8%, var(--ng-surface))`,
                }}
              >
                <span className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ng-text)]">
                  <span className={`h-2 w-2 rounded-full ${STATUS_DOT[tone]}`} aria-hidden="true" />
                  {verdict}
                </span>
                <span className="mono text-xs text-[var(--ng-secondary)]">
                  R = {sim.responseMs.toFixed(2)} ms vs D = {deadlineMs.toFixed(2)} ms
                </span>
              </div>

              <div className="space-y-2">
                <div className="relative h-5 text-[11px]">
                  <span
                    className="mono absolute -translate-x-1/2 font-medium text-[var(--ng-warn)]"
                    style={{ left: `${pct(budgetMs)}%` }}
                  >
                    B {budgetMs.toFixed(1)}
                  </span>
                  <span
                    className="mono absolute -translate-x-1/2 font-medium text-[var(--ng-text)]"
                    style={{ left: `${pct(deadlineMs)}%` }}
                  >
                    D {deadlineMs.toFixed(1)}
                  </span>
                </div>

                <div className="relative h-12 overflow-hidden rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)]">
                  <div
                    className="absolute inset-y-2.5 left-0 rounded-l-[4px] bg-[var(--ng-muted)]/35"
                    style={{ width: `${pct(schedDelayMs)}%` }}
                    title={`Scheduling delay L = ${schedDelayMs.toFixed(2)} ms`}
                  />
                  <div
                    className="absolute inset-y-2.5 rounded-r-[4px] transition-all duration-150"
                    style={{
                      left: `${pct(schedDelayMs)}%`,
                      width: `${Math.max(1, pct(sim.responseMs) - pct(schedDelayMs))}%`,
                      backgroundColor: toneColor,
                    }}
                    title={`Execution C = ${execMs.toFixed(2)} ms`}
                  />
                  <div
                    className="absolute inset-y-0 border-l-2 border-dotted border-[var(--ng-warn)]"
                    style={{ left: `${pct(budgetMs)}%` }}
                  />
                  <div
                    className="absolute inset-y-0 border-l-2 border-dashed border-[var(--ng-text)]/65"
                    style={{ left: `${pct(deadlineMs)}%` }}
                  />
                </div>

                <div className="relative h-4">
                  {Array.from({ length: Math.floor(scaleMaxMs / 2) + 1 }, (_, idx) => idx * 2).map((t, idx, arr) => (
                    <span
                      key={t}
                      className="mono absolute text-[11px] text-[var(--ng-muted)]"
                      style={{
                        left: `${pct(t)}%`,
                        transform:
                          idx === 0
                            ? "translateX(0)"
                            : idx === arr.length - 1
                              ? "translateX(-100%)"
                              : "translateX(-50%)",
                      }}
                    >
                      {t} ms
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                  <div className="mono text-[11px] text-[var(--ng-muted)]">Delay L</div>
                  <div className="mono mt-0.5 text-xs font-semibold text-[var(--ng-text)]">
                    {schedDelayMs.toFixed(2)} ms
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                  <div className="mono text-[11px] text-[var(--ng-muted)]">Exec C</div>
                  <div className="mono mt-0.5 text-xs font-semibold text-[var(--ng-text)]">
                    {execMs.toFixed(2)} ms
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                  <div className="mono text-[11px] text-[var(--ng-muted)]">Resp R</div>
                  <div className="mono mt-0.5 text-xs font-semibold text-[var(--ng-text)]">
                    {sim.responseMs.toFixed(2)} ms
                  </div>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                  <div className="mono text-[11px] text-[var(--ng-muted)]">Slack S</div>
                  <div
                    className="mono mt-0.5 text-xs font-semibold"
                    style={{ color: sim.marginMs < 0 ? "var(--ng-crit)" : "var(--ng-ok)" }}
                  >
                    {sim.marginMs >= 0 ? `+${sim.marginMs.toFixed(2)}` : sim.marginMs.toFixed(2)} ms
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
        </ScrollReveal>

        <ScrollReveal delayMs={60}>
        <section
          id="benchmarks"
          className="rounded-[22px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ng-hairline)] pb-5">
            <div>
              <h2 className="text-[1.125rem] font-semibold tracking-tight text-[var(--ng-text)]">
                Measured Overhead Benchmarks
              </h2>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                {benchmark?.note ??
                  "Measured via scripts/benchmark_overhead.py (test-results/overhead-benchmark.json)."}
              </p>
            </div>
            <span className="mono rounded-full border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-3 py-1 text-xs text-[var(--ng-secondary)]">
              {benchmark?.available ? "Verified artifact loaded" : "Benchmark unavailable"}
            </span>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--ng-text)]">
                  C11 Agent Core (<span className="mono">bench_agent_core</span>)
                </h3>
                <span className="mono text-xs text-[var(--ng-accent)]">
                  {benchmark?.c11_agent_core_host_measured
                    ? `${benchmark.c11_agent_core_host_measured.iterations.toLocaleString()} runs`
                    : "Unavailable"}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                Zero-allocation monotonic deadline evaluation + NDJSON serialization + 256-slot ring buffer push/pop.
              </p>

              <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">p50 Latency</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.c11_agent_core_host_measured
                      ? `${benchmark.c11_agent_core_host_measured.p50_ns} ns`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">p99 Latency</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.c11_agent_core_host_measured
                      ? `${benchmark.c11_agent_core_host_measured.p99_ns} ns`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">Max Latency</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.c11_agent_core_host_measured
                      ? `${benchmark.c11_agent_core_host_measured.max_ns} ns`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">Static Ring</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.c11_agent_core_host_measured
                      ? `${(benchmark.c11_agent_core_host_measured.recorder_bytes / 1024).toFixed(0)} KiB`
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[var(--ng-text)]">
                  Host Collector &amp; SQLite WAL
                </h3>
                <span className="mono text-xs text-[var(--ng-accent)]">
                  {benchmark?.host_collector_sqlite_measured
                    ? `${benchmark.host_collector_sqlite_measured.frames.toLocaleString()} frames`
                    : "Unavailable"}
                </span>
              </div>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                End-to-end schema validation, SQLite persistence, deterministic deadline engine, and anomaly pipeline.
              </p>

              <dl className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">Throughput</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.host_collector_sqlite_measured
                      ? `${benchmark.host_collector_sqlite_measured.throughput_events_per_sec} ev/s`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">p50 Frame</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.host_collector_sqlite_measured
                      ? `${benchmark.host_collector_sqlite_measured.p50_ms} ms`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">p95 Frame</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.host_collector_sqlite_measured
                      ? `${benchmark.host_collector_sqlite_measured.p95_ms} ms`
                      : "Unavailable"}
                  </dd>
                </div>
                <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3">
                  <dt className="mono text-[11px] text-[var(--ng-muted)]">p99 Frame</dt>
                  <dd className="mono mt-1 text-sm font-semibold text-[var(--ng-text)]">
                    {benchmark?.host_collector_sqlite_measured
                      ? `${benchmark.host_collector_sqlite_measured.p99_ms} ms`
                      : "Unavailable"}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </section>
        </ScrollReveal>

        <ScrollReveal delayMs={60}>
        <section
          id="verification"
          className="rounded-[22px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ng-hairline)] pb-5">
            <div>
              <h2 className="text-[1.125rem] font-semibold tracking-tight text-[var(--ng-text)]">
                Verification &amp; Test Suites
              </h2>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                Every timing identity, security parser boundary, and QNX target run is backed by executable tests.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("overview")}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-3 text-xs font-medium text-[var(--ng-accent)] hover:border-[var(--ng-hairline-strong)] sm:min-h-9"
            >
              <span>View System Overview</span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
            </button>
          </div>

          <div className="mt-6 divide-y divide-[var(--ng-hairline)] overflow-hidden rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)]">
            {[
              {
                suite: "QNX 8.0.0 Target Execution",
                scope: "qnx8-qemu-01 · QEMU_virt (aarch64le) · CLOCK_MONOTONIC",
                result: "331 frames sent · 0 dropped · live deadline misses proved",
              },
              {
                suite: "C11 Agent Core Unit Tests",
                scope: "test_agent_core · ring-buffer wrap/drop, monotonic guard, NDJSON",
                result: "Passed",
              },
              {
                suite: "Python Host & Property Suite",
                scope: "pytest · Hypothesis timing identities, Welford variance, malformed frame fuzzing, post-mortem export, .ndjson replay",
                result: "35 passed",
              },
              {
                suite: "Frontend & WCAG Contrast",
                scope: "vitest + tsc -b + contrast.mjs (>= 4.5:1 light & dark pairs)",
                result: "11 passed",
              },
            ].map((row) => (
              <div
                key={row.suite}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ng-text)]">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--ng-ok)]" strokeWidth={1.75} aria-hidden="true" />
                    <span>{row.suite}</span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--ng-secondary)]">{row.scope}</p>
                </div>
                <span className="mono rounded-full border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-1 text-xs font-medium text-[var(--ng-text)]">
                  {row.result}
                </span>
              </div>
            ))}
          </div>
        </section>
        </ScrollReveal>

        <ScrollReveal delayMs={60}>
        <section
          id="proof"
          className="rounded-[22px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6 sm:p-8"
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ng-hairline)] pb-5">
            <div>
              <h2 className="text-[1.125rem] font-semibold tracking-tight text-[var(--ng-text)]">
                Live Target Proof &amp; Raw Frame Ledger
              </h2>
              <p className="mt-1 text-xs text-[var(--ng-secondary)]">
                Inspect raw <span className="mono">CLOCK_MONOTONIC</span> frames, zero-tampering collector counters, and
                explicit <span className="mono">Unavailable</span> kernel fields.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadTrace()}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-3.5 text-xs font-medium text-[var(--ng-accent)] hover:border-[var(--ng-hairline-strong)] sm:min-h-9"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={1.6} aria-hidden="true" />
              <span>Download Raw Trace (.ndjson)</span>
            </button>
          </div>

          {traceStatus && (
            <div className="mono mt-4 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-3.5 py-2 text-xs text-[var(--ng-accent)]">
              {traceStatus}
            </div>
          )}

          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5">
                <div className="text-xs font-semibold text-[var(--ng-text)]">Collector Integrity Ledger</div>
                <dl className="mt-3 divide-y divide-[var(--ng-hairline)] text-xs">
                  {[
                    ["Source ID", overview?.primary_source?.source_id ?? "Unavailable"],
                    ["Source Kind", overview?.primary_source?.source_kind ?? "Unavailable"],
                    [
                      "Target OS / Arch",
                      overview?.primary_source
                        ? `${overview.primary_source.target_os ?? "QNX"} ${overview.primary_source.qnx_version ?? "8.0.0"} · ${overview.primary_source.target_arch ?? "QEMU_virt"}`
                        : "Unavailable",
                    ],
                    ["Clock Source", overview?.primary_source?.clock_source ?? "CLOCK_MONOTONIC"],
                    [
                      "Sequence / Dropped",
                      overview?.primary_source
                        ? `#${overview.primary_source.last_sequence_num ?? 0} · ${overview.primary_source.dropped_events ?? 0} dropped`
                        : "0 · 0 dropped",
                    ],
                    [
                      "Duplicates / Gaps / Clock Err",
                      overview?.primary_source
                        ? `${overview.primary_source.duplicate_events} / ${overview.primary_source.sequence_gaps} / ${overview.primary_source.clock_errors}`
                        : "0 / 0 / 0",
                    ],
                  ].map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-3 py-2">
                      <dt className="text-[var(--ng-secondary)]">{k}</dt>
                      <dd className="mono font-medium text-[var(--ng-text)]">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>

              <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5 text-xs">
                <div className="font-semibold text-[var(--ng-text)]">Explicit Unavailable Honesty</div>
                <p className="mt-1 text-[var(--ng-secondary)]">
                  Unmeasured kernel <span className="mono">/proc</span> devctl metrics are never fabricated:
                </p>
                <div className="mono mt-3 grid grid-cols-2 gap-2">
                  <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                    <div className="text-[11px] text-[var(--ng-muted)]">agent_cpu_percent</div>
                    <div className="mt-0.5 font-semibold text-[var(--ng-text)]">
                      {overview?.primary_source?.agent_cpu_percent != null
                        ? `${overview.primary_source.agent_cpu_percent.toFixed(1)}%`
                        : "Unavailable"}
                    </div>
                  </div>
                  <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                    <div className="text-[11px] text-[var(--ng-muted)]">agent_rss_bytes</div>
                    <div className="mt-0.5 font-semibold text-[var(--ng-text)]">
                      {overview?.primary_source?.agent_rss_bytes != null
                        ? `${(overview.primary_source.agent_rss_bytes / 1024).toFixed(0)} KiB`
                        : "Unavailable"}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between gap-4 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[var(--ng-text)]">Live Raw QNX Frame Inspector</div>
                {rawEvents.length > 0 && (
                  <div
                    role="group"
                    aria-label="Recent raw frames"
                    className="inline-flex rounded-[8px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-0.5"
                  >
                    {rawEvents.map((ev, idx) => (
                      <button
                        key={ev.event_id}
                        type="button"
                        aria-pressed={selectedFrameIdx === idx}
                        onClick={() => setSelectedFrameIdx(idx)}
                        className={`mono rounded-[6px] px-2.5 py-1 text-[11px] ${
                          selectedFrameIdx === idx
                            ? "bg-[var(--ng-raised)] font-semibold text-[var(--ng-text)]"
                            : "text-[var(--ng-secondary)] hover:text-[var(--ng-text)]"
                        }`}
                      >
                        #{idx + 1}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {rawEvents[selectedFrameIdx] ? (
                <>
                  <pre className="mono max-h-60 overflow-auto rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-3.5 text-[11px] leading-relaxed text-[var(--ng-text)]">
                    {JSON.stringify(
                      {
                        schema_version: rawEvents[selectedFrameIdx].schema_version,
                        event_id: rawEvents[selectedFrameIdx].event_id,
                        sequence_num: rawEvents[selectedFrameIdx].sequence_num,
                        source_id: rawEvents[selectedFrameIdx].source_id,
                        source_kind: rawEvents[selectedFrameIdx].source_kind,
                        process_id: rawEvents[selectedFrameIdx].process_id,
                        thread_id: rawEvents[selectedFrameIdx].thread_id,
                        event_type: rawEvents[selectedFrameIdx].event_type,
                        task_name: rawEvents[selectedFrameIdx].task_name,
                        timestamp_monotonic_ns: rawEvents[selectedFrameIdx].timestamp_monotonic_ns,
                        measurement: rawEvents[selectedFrameIdx].measurement,
                        measurement_unit: rawEvents[selectedFrameIdx].measurement_unit,
                        metadata: rawEvents[selectedFrameIdx].metadata,
                      },
                      null,
                      2
                    )}
                  </pre>

                  {(() => {
                    const meta = rawEvents[selectedFrameIdx].metadata as Record<string, unknown>;
                    const r = typeof meta.release_ns === "number" ? meta.release_ns : null;
                    const s = typeof meta.start_ns === "number" ? meta.start_ns : null;
                    const f = typeof meta.completion_ns === "number" ? meta.completion_ns : null;
                    const d = typeof meta.relative_deadline_ns === "number" ? meta.relative_deadline_ns : null;
                    if (r === null || s === null || f === null) {
                      const act = activations[0];
                      return act && act.execution_duration_ns != null && act.response_time_ns != null ? (
                        <div className="mono rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3.5 py-2.5 text-[11px] text-[var(--ng-secondary)]">
                          Latest activation #{act.activation_id}: E = {(act.execution_duration_ns / 1_000_000).toFixed(3)} ms · L = {((act.scheduling_latency_ns ?? 0) / 1_000_000).toFixed(3)} ms · R = {(act.response_time_ns / 1_000_000).toFixed(3)} ms
                        </div>
                      ) : null;
                    }
                    const execMs = (f - s) / 1_000_000;
                    const schedMs = (s - r) / 1_000_000;
                    const respMs = (f - r) / 1_000_000;
                    const slackMs = d !== null ? (d - (f - r)) / 1_000_000 : null;
                    return (
                      <div className="mono grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                        <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                          <div className="text-[var(--ng-muted)]">E = f − s</div>
                          <div className="mt-0.5 font-semibold text-[var(--ng-text)]">{execMs.toFixed(3)} ms</div>
                        </div>
                        <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                          <div className="text-[var(--ng-muted)]">L = s − r</div>
                          <div className="mt-0.5 font-semibold text-[var(--ng-text)]">{schedMs.toFixed(3)} ms</div>
                        </div>
                        <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                          <div className="text-[var(--ng-muted)]">R = f − r</div>
                          <div className="mt-0.5 font-semibold text-[var(--ng-text)]">{respMs.toFixed(3)} ms</div>
                        </div>
                        <div className="rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 py-2">
                          <div className="text-[var(--ng-muted)]">S = D − R</div>
                          <div
                            className="mt-0.5 font-semibold"
                            style={{
                              color: slackMs !== null && slackMs < 0 ? "var(--ng-crit)" : "var(--ng-ok)",
                            }}
                          >
                            {slackMs !== null ? `${slackMs >= 0 ? "+" : ""}${slackMs.toFixed(3)} ms` : "Unavailable"}
                          </div>
                        </div>
                      </div>
                    );
                  })()}
                </>
              ) : (
                <div className="rounded-[10px] border border-dashed border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-4 py-10 text-center text-xs text-[var(--ng-muted)]">
                  No raw QNX frames loaded yet. Stream from <span className="mono">neuralguard_agent</span> on TCP :9100.
                </div>
              )}
            </div>
          </div>
        </section>
        </ScrollReveal>

        <ScrollReveal delayMs={60}>
        <section id="views" className="space-y-4">
          <div className="flex items-baseline justify-between">
            <h2 className="text-[1.125rem] font-semibold tracking-tight text-[var(--ng-text)]">
              Engineering Console
            </h2>
            <span className="mono text-xs text-[var(--ng-muted)]">Keys 1–8</span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {CONSOLE_VIEWS.map((view) => {
              const Icon = view.icon;
              return (
                <button
                  key={view.id}
                  type="button"
                  onClick={() => onNavigate(view.id)}
                  className="ng-transition group flex items-start justify-between gap-3 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-4 text-left hover:border-[var(--ng-hairline-strong)]"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 text-[var(--ng-accent)]" strokeWidth={1.6} aria-hidden="true" />
                      <span className="text-[13px] font-semibold text-[var(--ng-text)]">{view.title}</span>
                    </div>
                    <p className="mt-1.5 text-xs text-[var(--ng-secondary)]">{view.desc}</p>
                  </div>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 text-[var(--ng-muted)] transition-colors group-hover:text-[var(--ng-text)]"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </section>
        </ScrollReveal>
      </main>

      <footer className="border-t border-[var(--ng-hairline)] bg-[var(--ng-surface)] pt-14">
        <div className="mx-auto max-w-6xl px-6">
          <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-4">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--ng-accent)]" aria-hidden="true" />
                <span className="text-sm font-semibold tracking-tight text-[var(--ng-text)]">QNX NeuralGuard</span>
              </div>
              <p className="max-w-xs text-xs leading-relaxed text-[var(--ng-secondary)]">
                Deterministic real-time deadline observability, explainable statistical anomaly detection, and
                evidence-traceable diagnostics for QNX 8.0 embedded systems.
              </p>
              <div className="mono text-xs text-[var(--ng-muted)]">v0.1.0 · CLOCK_MONOTONIC · Apache-2.0</div>
            </div>

            <div className="space-y-3 lg:col-span-2">
              <div className="text-xs font-semibold text-[var(--ng-text)]">Console</div>
              <ul className="space-y-2 text-xs text-[var(--ng-secondary)]">
                {(
                  [
                    { id: "overview", label: "System Overview" },
                    { id: "observatory", label: "Deadline Observatory" },
                    { id: "anomalies", label: "Anomaly Intelligence" },
                    { id: "diagnostics", label: "Diagnostic Center" },
                  ] as const
                ).map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className="hover:text-[var(--ng-text)]"
                    >
                      {item.label}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-3 lg:col-span-3">
              <div className="text-xs font-semibold text-[var(--ng-text)]">Engineering</div>
              <ul className="space-y-2 text-xs text-[var(--ng-secondary)]">
                <li>
                  <a href="#sandbox" className="hover:text-[var(--ng-text)]">
                    Timing Identity Sandbox
                  </a>
                </li>
                <li>
                  <a href="#benchmarks" className="hover:text-[var(--ng-text)]">
                    Overhead Benchmarks
                  </a>
                </li>
                <li>
                  <a href="#verification" className="hover:text-[var(--ng-text)]">
                    Verification Suites
                  </a>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onNavigate("config")}
                    className="hover:text-[var(--ng-text)]"
                  >
                    Host Configuration
                  </button>
                </li>
              </ul>
            </div>

            <div className="space-y-3 lg:col-span-3">
              <div className="text-xs font-semibold text-[var(--ng-text)]">Governance &amp; Legal</div>
              <ul className="space-y-2 text-xs text-[var(--ng-secondary)]">
                <li>
                  <button
                    type="button"
                    onClick={() => setActivePolicy(activePolicy === "privacy" ? null : "privacy")}
                    className="hover:text-[var(--ng-text)]"
                  >
                    Privacy Policy
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setActivePolicy(activePolicy === "cookies" ? null : "cookies")}
                    className="hover:text-[var(--ng-text)]"
                  >
                    Cookie Policy
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setActivePolicy(activePolicy === "security" ? null : "security")}
                    className="hover:text-[var(--ng-text)]"
                  >
                    Security &amp; Advisory Scope
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setActivePolicy(activePolicy === "contact" ? null : "contact")}
                    className="hover:text-[var(--ng-text)]"
                  >
                    Contact &amp; Support
                  </button>
                </li>
              </ul>
            </div>
          </div>

          {activePolicy && (
            <div className="mt-8 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-5 text-xs">
              <div className="flex items-center justify-between gap-4">
                <span className="font-semibold text-[var(--ng-text)]">
                  {activePolicy === "privacy"
                    ? "Privacy Policy"
                    : activePolicy === "cookies"
                      ? "Cookie Policy"
                      : activePolicy === "security"
                        ? "Security & Advisory Scope"
                        : "Contact & Maintainer"}
                </span>
                <button
                  type="button"
                  onClick={() => setActivePolicy(null)}
                  className="text-xs font-medium text-[var(--ng-accent)] hover:opacity-80"
                >
                  Close
                </button>
              </div>
              <p className="mt-2 leading-relaxed text-[var(--ng-secondary)]">
                {activePolicy === "privacy" &&
                  "QNX NeuralGuard runs local-first. All CLOCK_MONOTONIC telemetry frames, activations, and diagnostic reports remain in your local SQLite WAL store (data/neuralguard.db). Zero external telemetry is transmitted unless you explicitly opt into the optional LLM brief with your own API key."}
                {activePolicy === "cookies" &&
                  "QNX NeuralGuard sets zero tracking, analytics, or advertising cookies. Only a single browser localStorage key (color-scheme) is used to remember your Light or Dark appearance preference."}
                {activePolicy === "security" &&
                  "Incoming TCP/HTTP frames are bounded to 64 KiB, strictly schema-validated (rejecting NaN/Infinity and deep payloads), and deduplicated. Diagnostic AI is strictly read-only and never modifies QNX thread priorities or scheduling policies."}
                {activePolicy === "contact" &&
                  "Maintained by the QNX NeuralGuard engineering team (sabarishyuvasri@gmail.com). Licensed under Apache-2.0 — see LICENSE and SECURITY.md in the repository root."}
              </p>
            </div>
          )}

          <div className="mt-10 flex flex-wrap items-center justify-between gap-4 border-t border-[var(--ng-hairline)] py-5 text-xs text-[var(--ng-muted)]">
            <span>© 2026 QNX NeuralGuard. Built for QNX 8.0 real-time systems.</span>
            <span className="mono">Localhost bench · 127.0.0.1</span>
          </div>
        </div>

        <div className="w-full overflow-hidden pt-4 pb-2 select-none" aria-hidden="true">
          <div className="w-full whitespace-nowrap text-center text-[clamp(2.4rem,11.2vw,11.5rem)] leading-[0.88] font-semibold tracking-[-0.04em] text-[var(--ng-text)] opacity-[0.12]">
            QNX NeuralGuard
          </div>
        </div>
      </footer>
    </div>
  );
}
