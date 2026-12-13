import React, { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertOctagon,
  Clock,
  Cpu,
  Home,
  LayoutDashboard,
  ListTree,
  Menu,
  Moon,
  Pause,
  Play,
  Settings,
  Stethoscope,
  Sun,
  X,
} from "lucide-react";
import { api } from "./services/api";
import { useTheme } from "./hooks/useTheme";
import { pageFromPath, pathFromPage } from "./utils/routes";
import type {
  AnomalyItem,
  DiagnosticItem,
  HostConfigPayload,
  OverviewResponse,
  PageId,
  SourceInfo,
  TaskActivation,
  TaskSummary,
  TelemetryEventRecord,
} from "./types";
import { ProvenanceBanner, StatusBadge } from "./components/UiPrimitives";
import { LandingPage } from "./pages/LandingPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PerformancePage } from "./pages/PerformancePage";
import { DeadlineObservatoryPage } from "./pages/DeadlineObservatoryPage";
import { AnomaliesPage } from "./pages/AnomaliesPage";
import { DiagnosticsPage } from "./pages/DiagnosticsPage";
import { ProcessesPage } from "./pages/ProcessesPage";
import { TimelinePage } from "./pages/TimelinePage";
import { ConfigPage } from "./pages/ConfigPage";

interface NavGroup {
  label: string;
  items: Array<{
    id: PageId;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Telemetry",
    items: [
      { id: "landing", label: "Product home", icon: Home },
      { id: "overview", label: "System overview", icon: LayoutDashboard },
      { id: "performance", label: "Real-time performance", icon: Activity },
      { id: "observatory", label: "Deadline observatory", icon: Clock },
      { id: "timeline", label: "Event timeline", icon: ListTree },
    ],
  },
  {
    label: "Diagnostics & system",
    items: [
      { id: "anomalies", label: "Anomaly intelligence", icon: AlertOctagon },
      { id: "diagnostics", label: "Diagnostic center", icon: Stethoscope },
      { id: "processes", label: "Process explorer", icon: Cpu },
      { id: "config", label: "Configuration", icon: Settings },
    ],
  },
];

const PAGE_TITLES: Record<PageId, string> = {
  landing: "QNX NeuralGuard",
  overview: "System overview",
  performance: "Real-time performance",
  observatory: "Deadline observatory",
  anomalies: "Anomaly intelligence",
  diagnostics: "Diagnostic center",
  processes: "Process and thread explorer",
  timeline: "Event timeline",
  config: "Configuration",
};

export function App() {
  const { preference, resolved, systemTheme, setPreference, toggle } = useTheme();
  const [page, setPage] = useState<PageId>(() => pageFromPath(window.location.pathname));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [streamPaused, setStreamPaused] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<string>("");

  const [allSources, setAllSources] = useState<SourceInfo[]>([]);
  const [selectedSource, setSelectedSource] = useState<string>("");
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [selectedTask, setSelectedTask] = useState<string>("");
  const [activations, setActivations] = useState<TaskActivation[]>([]);
  const [cpuSeries, setCpuSeries] = useState<TelemetryEventRecord[]>([]);
  const [memorySeries, setMemorySeries] = useState<TelemetryEventRecord[]>([]);
  const [anomalies, setAnomalies] = useState<AnomalyItem[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticItem[]>([]);
  const [processes, setProcesses] = useState<TelemetryEventRecord[]>([]);
  const [threads, setThreads] = useState<TelemetryEventRecord[]>([]);
  const [events, setEvents] = useState<TelemetryEventRecord[]>([]);
  const [config, setConfig] = useState<HostConfigPayload | null>(null);

  const [anomFilter, setAnomFilter] = useState({
    severity: "",
    taskName: "",
    metricName: "",
    resolved: "",
  });
  const [eventFilter, setEventFilter] = useState({ eventType: "", severity: "", search: "" });

  const refreshAll = useCallback(async () => {
    const src = selectedSource || undefined;
    try {
      const [globalOv, ov, tRes, actRes, tsRes, anomRes, diagRes, procRes, evtRes, cfgRes] =
        await Promise.all([
          src ? api.getOverview() : Promise.resolve(null),
          api.getOverview(src),
          api.getTasks(src),
          api.getActivations(selectedTask || undefined, 400, src),
          api.getTimeSeries(300, src),
          api.getAnomalies({ ...anomFilter, sourceId: src }),
          api.getDiagnostics(undefined, src),
          api.getProcesses(src),
          api.getEvents({ ...eventFilter, sourceId: src }),
          api.getConfig(),
        ]);

      setAllSources(globalOv ? globalOv.sources : ov.sources);
      setOverview(ov);
      setTasks(tRes.tasks);
      setActivations(actRes.activations);
      setCpuSeries(tsRes.cpu);
      setMemorySeries(tsRes.memory);
      setAnomalies(anomRes.anomalies);
      setDiagnostics(diagRes.diagnostics);
      setProcesses(procRes.processes);
      setThreads(procRes.threads);
      setEvents(evtRes.events);
      setConfig(cfgRes);
      setLastSyncTime(new Date().toLocaleTimeString([], { hour12: false }));
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Host API unreachable (${err.message}). Start scripts/start_host.sh on 127.0.0.1:8080.`
          : "Host API unreachable."
      );
    } finally {
      setLoading(false);
    }
  }, [selectedSource, selectedTask, anomFilter, eventFilter]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  useEffect(() => {
    if (api.isStaticSnapshot()) {
      setWsConnected(false);
      return;
    }
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let closedByCleanup = false;

    const connect = () => {
      if (api.isStaticSnapshot()) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/stream`);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByCleanup && !api.isStaticSnapshot()) {
          timer = window.setTimeout(connect, 2500);
        }
      };
      ws.onmessage = () => {
        if (!streamPaused && !document.hidden) {
          void refreshAll();
        }
      };
    };

    connect();
    return () => {
      closedByCleanup = true;
      if (timer) window.clearTimeout(timer);
      if (ws) ws.close();
    };
  }, [refreshAll, streamPaused, loading]);

  const navigateTo = useCallback((id: PageId, replace = false) => {
    setPage(id);
    setMobileNavOpen(false);
    const targetPath = pathFromPage(id);
    if (window.location.pathname !== targetPath) {
      if (replace) {
        window.history.replaceState({ page: id }, "", targetPath);
      } else {
        window.history.pushState({ page: id }, "", targetPath);
      }
    }
  }, []);

  const handleReset = async () => {
    await api.resetAll();
    setSelectedSource("");
    setSelectedTask("");
    await refreshAll();
  };

  const handleSaveConfig = async (body: Record<string, unknown>) => {
    const updated = await api.updateConfig(body);
    setConfig(updated);
    await refreshAll();
  };

  const selectPage = (id: PageId) => {
    navigateTo(id);
  };

  useEffect(() => {
    document.title =
      page === "landing"
        ? "QNX NeuralGuard — Real-Time Observability & Diagnostics"
        : `${PAGE_TITLES[page]} — QNX NeuralGuard`;
  }, [page]);

  useEffect(() => {
    const onPopState = () => {
      setPage(pageFromPath(window.location.pathname));
      setMobileNavOpen(false);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const pageOrder: PageId[] = [
      "overview",
      "performance",
      "observatory",
      "timeline",
      "anomalies",
      "diagnostics",
      "processes",
      "config",
    ];
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "0") {
        navigateTo("landing");
        return;
      }
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < pageOrder.length) {
        navigateTo(pageOrder[idx]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigateTo]);

  const renderNavContent = () => (
    <div className="flex h-full flex-col justify-between p-4">
      <div>
        <div className="flex items-center justify-between px-2 py-2">
          <button
            type="button"
            onClick={() => selectPage("landing")}
            className="flex items-center gap-2 rounded-lg text-left hover:opacity-85"
          >
            <span className="flex h-5 w-5 shrink-0 items-center justify-center">
              <span className="h-2 w-2 rounded-full bg-[var(--ng-accent)]" aria-hidden="true" />
            </span>
            <span className="text-base font-medium tracking-tight text-[var(--ng-text)]">
              QNX NeuralGuard
            </span>
          </button>
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setMobileNavOpen(false)}
            className="rounded p-1 text-[var(--ng-muted)] hover:bg-[var(--ng-raised)] hover:text-[var(--ng-text)] lg:hidden"
          >
            <X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Primary" className="mt-2">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="mt-6 first:mt-2">
              <div className="mb-2 px-2 text-xs font-normal text-[var(--ng-muted)]">
                {group.label}
              </div>
              <div className="space-y-1">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const active = page === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => selectPage(item.id)}
                      className={`ng-transition flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm ${active
                        ? "bg-[var(--ng-raised)] font-medium text-[var(--ng-text)]"
                        : "font-normal text-[var(--ng-secondary)] hover:bg-[var(--ng-surface)] hover:text-[var(--ng-text)]"
                        }`}
                    >
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                        <Icon
                          className={`h-4 w-4 ${active ? "text-[var(--ng-accent)]" : "text-[var(--ng-muted)]"}`}
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      <div className="border-t border-[var(--ng-hairline)] pt-4 text-xs text-[var(--ng-muted)]">
        <div className="mono">v0.1.0 · Host bench</div>
        <div className="mt-1">Advisory diagnostics only</div>
      </div>
    </div>
  );

  if (page === "landing") {
    return (
      <LandingPage
        overview={overview}
        tasks={tasks}
        activations={activations}
        resolvedTheme={resolved}
        onToggleTheme={toggle}
        onNavigate={selectPage}
      />
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--ng-bg)] text-[var(--ng-text)]">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-[var(--ng-btn-primary-bg)] focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-[var(--ng-btn-primary-text)]"
      >
        Skip to main content
      </a>

      <aside className="hidden w-60 shrink-0 border-r border-[var(--ng-hairline)] bg-[var(--ng-sidebar)] lg:block">
        {renderNavContent()}
      </aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-50 w-64 border-r border-[var(--ng-hairline)] bg-[var(--ng-sidebar)]">
            {renderNavContent()}
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="ng-glass sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-[var(--ng-hairline)] px-6 py-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Open navigation"
              aria-expanded={mobileNavOpen}
              onClick={() => setMobileNavOpen(true)}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-[10px] p-2 text-[var(--ng-secondary)] hover:bg-[var(--ng-raised)] hover:text-[var(--ng-text)] sm:min-h-9 sm:min-w-9 lg:hidden"
            >
              <Menu className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
            </button>
            <h1 className="text-[1.375rem] font-semibold tracking-tight text-[var(--ng-text)]">{PAGE_TITLES[page]}</h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allSources.length > 0 && (
              <label className="inline-flex items-center gap-2 text-xs text-[var(--ng-secondary)]">
                <span className="sr-only">Source filter</span>
                <select
                  aria-label="Telemetry source"
                  value={selectedSource}
                  onChange={(e) => {
                    setSelectedSource(e.target.value);
                    setSelectedTask("");
                  }}
                  className="h-9 min-h-11 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-2.5 text-xs text-[var(--ng-text)] sm:min-h-9"
                >
                  <option value="">All sources ({allSources.length})</option>
                  {allSources.map((s) => (
                    <option key={s.source_id} value={s.source_id}>
                      {s.source_id} ({s.source_kind})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <button
              type="button"
              onClick={toggle}
              aria-label={resolved === "dark" ? "Switch to Light Mode" : "Switch to Dark Mode"}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-2 rounded-[10px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 text-xs font-medium text-[var(--ng-secondary)] hover:border-[var(--ng-hairline-strong)] hover:text-[var(--ng-text)] active:scale-[0.98] sm:min-h-9"
            >
              {resolved === "dark" ? (
                <Sun className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{resolved === "dark" ? "Light Mode" : "Dark Mode"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const next = !streamPaused;
                setStreamPaused(next);
                if (!next) void refreshAll();
              }}
              aria-pressed={streamPaused}
              aria-label={streamPaused ? "Resume live stream" : "Pause live stream"}
              className="ng-transition inline-flex h-9 min-h-11 items-center gap-1.5 rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-3 text-xs text-[var(--ng-secondary)] hover:border-[var(--ng-hairline-strong)] hover:text-[var(--ng-text)] active:scale-[0.98] sm:min-h-9"
            >
              {streamPaused ? (
                <Play className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Pause className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
              )}
              <span>{streamPaused ? "Paused" : "Live"}</span>
              {lastSyncTime && <span className="mono text-[var(--ng-muted)]">{lastSyncTime}</span>}
            </button>

            <StatusBadge
              tone={api.isStaticSnapshot() ? "info" : streamPaused ? "muted" : wsConnected ? "ok" : "warning"}
              label={
                api.isStaticSnapshot()
                  ? "QNX 8.0.0 snapshot"
                  : streamPaused
                    ? "Updates paused"
                    : wsConnected
                      ? "Stream connected"
                      : "Reconnecting"
              }
            />
            {overview && (
              <StatusBadge
                tone={
                  overview.total_deadline_violations > 0
                    ? "critical"
                    : overview.active_anomalies > 0
                      ? "warning"
                      : "ok"
                }
                label={
                  overview.total_deadline_violations > 0
                    ? `${overview.total_deadline_violations} missed deadlines`
                    : overview.active_anomalies > 0
                      ? `${overview.active_anomalies} active anomalies`
                      : "Deadlines met"
                }
              />
            )}
          </div>
        </header>

        <main id="main-content" className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 p-6 pb-24 lg:pb-6">
          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-[var(--ng-crit)] bg-[var(--ng-surface)] px-4 py-3 text-xs text-[var(--ng-text)]"
            >
              {errorMsg}
            </div>
          )}

          <ProvenanceBanner
            qnxConnected={overview?.qnx_target_connected ?? false}
            primarySource={overview?.primary_source}
          />

          {loading ? (
            <div className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-8 text-center text-xs text-[var(--ng-muted)]">
              Loading telemetry state from host engine
            </div>
          ) : (
            <>
              {page === "overview" && (
                <OverviewPage
                  overview={overview}
                  tasks={tasks}
                  onReset={handleReset}
                  onTraceReplayed={() => void refreshAll()}
                />
              )}
              {page === "performance" && (
                <PerformancePage
                  tasks={tasks}
                  selectedTask={selectedTask}
                  onSelectTask={setSelectedTask}
                  activations={activations}
                  cpuSeries={cpuSeries}
                  memorySeries={memorySeries}
                />
              )}
              {page === "observatory" && (
                <DeadlineObservatoryPage
                  tasks={tasks}
                  activations={activations}
                  selectedTask={selectedTask}
                  onSelectTask={setSelectedTask}
                />
              )}
              {page === "anomalies" && (
                <AnomaliesPage anomalies={anomalies} onFilterChange={setAnomFilter} />
              )}
              {page === "diagnostics" && <DiagnosticsPage diagnostics={diagnostics} />}
              {page === "processes" && (
                <ProcessesPage processes={processes} threads={threads} tasks={tasks} />
              )}
              {page === "timeline" && (
                <TimelinePage events={events} onFilterChange={setEventFilter} />
              )}
              {page === "config" && (
                <ConfigPage
                  config={config}
                  onSaveConfig={handleSaveConfig}
                  themePreference={preference}
                  systemTheme={systemTheme}
                  onThemePreferenceChange={setPreference}
                />
              )}
            </>
          )}
        </main>

        <nav
          aria-label="Mobile quick tabs"
          className="ng-glass fixed bottom-3 left-1/2 z-30 flex w-[min(92vw,380px)] -translate-x-1/2 items-center justify-around rounded-full border border-[var(--ng-hairline)] p-1 lg:hidden"
        >
          {(
            [
              { id: "overview", label: "Overview", icon: LayoutDashboard },
              { id: "observatory", label: "Deadlines", icon: Clock },
              { id: "anomalies", label: "Anomalies", icon: AlertOctagon },
              { id: "diagnostics", label: "Diagnose", icon: Stethoscope },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = page === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => selectPage(tab.id)}
                className={`ng-transition flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-2 py-1 text-[11px] ${
                  active
                    ? "bg-[var(--ng-raised)] font-semibold text-[var(--ng-accent)]"
                    : "font-medium text-[var(--ng-secondary)]"
                }`}
              >
                <Icon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default App;
