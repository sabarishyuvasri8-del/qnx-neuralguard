import React, { useEffect, useState } from "react";
import type { HostConfigPayload } from "../types";
import type { ResolvedTheme, ThemePreference } from "../hooks/useTheme";
import { StatusBadge } from "../components/UiPrimitives";

export function ConfigPage({
  config,
  onSaveConfig,
  themePreference,
  systemTheme,
  onThemePreferenceChange,
}: {
  config: HostConfigPayload | null;
  onSaveConfig: (body: Record<string, unknown>) => Promise<void>;
  themePreference: ThemePreference;
  systemTheme: ResolvedTheme;
  onThemePreferenceChange: (pref: ThemePreference) => void;
}) {
  const [zWarn, setZWarn] = useState("3.0");
  const [zCrit, setZCrit] = useState("5.0");
  const [ewmaAlpha, setEwmaAlpha] = useState("0.25");
  const [consecMiss, setConsecMiss] = useState("3");
  const [gapTimeout, setGapTimeout] = useState("5.0");
  const [retention, setRetention] = useState("100000");
  const [useIf, setUseIf] = useState(true);
  const [savedMsg, setSavedMsg] = useState("");

  useEffect(() => {
    if (!config) return;
    setZWarn(String(config.thresholds.zscore_warning));
    setZCrit(String(config.thresholds.zscore_critical));
    setEwmaAlpha(String(config.thresholds.ewma_alpha));
    setConsecMiss(String(config.thresholds.consecutive_miss_critical));
    setGapTimeout(String(config.thresholds.telemetry_gap_timeout_sec));
    setRetention(String(config.retention_max_events));
    setUseIf(config.thresholds.enable_isolation_forest);
  }, [config]);

  if (!config) {
    return <p className="text-xs text-[var(--ng-muted)]">Loading configuration</p>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg("");
    await onSaveConfig({
      zscore_warning: Number(zWarn),
      zscore_critical: Number(zCrit),
      ewma_alpha: Number(ewmaAlpha),
      consecutive_miss_critical: Number(consecMiss),
      telemetry_gap_timeout_sec: Number(gapTimeout),
      retention_max_events: Number(retention),
      enable_isolation_forest: useIf,
    });
    setSavedMsg("Host analytics settings updated.");
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <form
        onSubmit={handleSubmit}
        className="space-y-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-[var(--ng-text)]">
            Host analytics and retention
          </h2>
          <StatusBadge tone="info" label="Host only" />
        </div>
        <p className="text-[var(--ng-secondary)]">{config.note}</p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Z-score warning threshold</span>
            <input
              type="number"
              step="0.1"
              min="1"
              max="20"
              value={zWarn}
              onChange={(e) => setZWarn(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Z-score critical threshold</span>
            <input
              type="number"
              step="0.1"
              min="1.5"
              max="30"
              value={zCrit}
              onChange={(e) => setZCrit(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">EWMA alpha (0.01 - 0.99)</span>
            <input
              type="number"
              step="0.05"
              min="0.05"
              max="0.95"
              value={ewmaAlpha}
              onChange={(e) => setEwmaAlpha(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Consecutive miss critical streak</span>
            <input
              type="number"
              min="1"
              max="100"
              value={consecMiss}
              onChange={(e) => setConsecMiss(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">Telemetry gap timeout (sec)</span>
            <input
              type="number"
              step="0.5"
              min="1"
              max="300"
              value={gapTimeout}
              onChange={(e) => setGapTimeout(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-[var(--ng-secondary)]">SQLite event retention cap</span>
            <input
              type="number"
              min="100"
              max="5000000"
              value={retention}
              onChange={(e) => setRetention(e.target.value)}
              className="mono rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-3 py-2 text-[var(--ng-text)]"
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-[var(--ng-text)]">
          <input
            type="checkbox"
            checked={useIf}
            onChange={(e) => setUseIf(e.target.checked)}
            className="accent-[var(--ng-accent)]"
          />
          Enable multivariate Isolation Forest detector (after 40 baseline samples)
        </label>

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            className="ng-transition rounded-lg bg-[var(--ng-btn-primary-bg)] px-4 py-2 font-medium text-[var(--ng-btn-primary-text)] hover:opacity-90 active:scale-[0.98]"
          >
            Save host configuration
          </button>
          {savedMsg && <span className="text-[var(--ng-ok)]">{savedMsg}</span>}
        </div>
      </form>

      <div className="space-y-6">
        <section className="space-y-3 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs">
          <h2 className="text-sm font-medium text-[var(--ng-text)]">Appearance</h2>
          <p className="text-[var(--ng-secondary)]">
            Choose Dark mode, White (light) mode, or follow your OS preference.
          </p>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="Color theme">
            {(
              [
                { id: "system", label: `System (${systemTheme})` },
                { id: "light", label: "White mode" },
                { id: "dark", label: "Dark mode" },
              ] as const
            ).map((opt) => {
              const selected = themePreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => onThemePreferenceChange(opt.id)}
                  className={`ng-transition rounded-lg border px-3 py-2 text-center font-medium ${
                    selected
                      ? "border-[var(--ng-accent)] bg-[var(--ng-raised)] text-[var(--ng-text)]"
                      : "border-[var(--ng-hairline)] bg-[var(--ng-bg)] text-[var(--ng-secondary)] hover:text-[var(--ng-text)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-[var(--ng-text)]">
              Target connection and safety guardrails
            </h2>
            <StatusBadge tone="ok" label="Target read-only" />
          </div>

          <dl className="grid grid-cols-2 gap-y-2 rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
            <dt className="text-[var(--ng-muted)]">TCP NDJSON listen</dt>
            <dd className="mono text-right text-[var(--ng-text)]">
              {config.ingest_host}:{config.ingest_port}
            </dd>
            <dt className="text-[var(--ng-muted)]">Ingest auth token</dt>
            <dd className="mono text-right text-[var(--ng-text)]">
              {config.auth_enabled ? "Configured (ENV)" : "Disabled (local dev)"}
            </dd>
            <dt className="text-[var(--ng-muted)]">Diagnostic mode</dt>
            <dd className="mono text-right text-[var(--ng-text)]">{config.diagnostic_mode}</dd>
            <dt className="text-[var(--ng-muted)]">SQLite storage path</dt>
            <dd className="mono text-right text-[var(--ng-secondary)]">{config.db_path}</dd>
          </dl>

          <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
            <h3 className="font-medium text-[var(--ng-text)]">Real-time safety separation</h3>
            <p className="mt-1 leading-relaxed text-[var(--ng-secondary)]">
              By architecture policy, this interface exposes zero controls that modify QNX 8.0 thread priorities, scheduling policies, CPU masks, or process states. Target instrumentation parameters are configured solely on the target binary at launch.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
