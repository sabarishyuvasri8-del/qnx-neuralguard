import { useState } from "react";
import { Download, Sparkles } from "lucide-react";
import type { DiagnosticItem } from "../types";
import { EmptyState, StatusBadge } from "../components/UiPrimitives";
import { api } from "../services/api";
import { formatMonotonicNs } from "../utils/format";

export function DiagnosticsPage({ diagnostics }: { diagnostics: DiagnosticItem[] }) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [useLlm, setUseLlm] = useState(false);
  const [briefState, setBriefState] = useState<{
    id: string;
    mode: string;
    reason?: string;
    brief: string;
  } | null>(null);
  const [busyBrief, setBusyBrief] = useState(false);
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const current = diagnostics.find((d) => d.diagnostic_id === selectedId) ?? diagnostics[0] ?? null;

  const handleExportMarkdown = async () => {
    if (!current) return;
    setExportMsg(null);
    try {
      const md = await api.exportDiagnosticMarkdown(current.diagnostic_id);
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `neuralguard-postmortem-${current.task_name}-${current.diagnostic_id}.md`;
      a.click();
      URL.revokeObjectURL(url);
      setExportMsg("Post-mortem Markdown downloaded.");
    } catch (err) {
      setExportMsg(err instanceof Error ? err.message : "Export failed");
    }
  };

  const handleGenerateBrief = async () => {
    if (!current) return;
    setBusyBrief(true);
    try {
      const res = await api.generateDiagnosticBrief(current.diagnostic_id, useLlm);
      setBriefState({
        id: current.diagnostic_id,
        mode: res.mode,
        reason: res.reason,
        brief: res.brief,
      });
    } catch (err) {
      setBriefState({
        id: current.diagnostic_id,
        mode: "error",
        brief: err instanceof Error ? err.message : "Failed to generate brief",
      });
    } finally {
      setBusyBrief(false);
    }
  };

  if (diagnostics.length === 0) {
    return (
      <EmptyState
        title="No diagnostic events recorded"
        detail="When deadline violations, execution overruns, resource growth, or anomalies occur, evidence-traceable explanations appear here"
      />
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.45fr]">
      <section aria-label="Diagnostic incidents list" className="rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5">
        <h2 className="mb-4 text-sm font-medium text-[var(--ng-text)]">
          Diagnostic reports ({diagnostics.length})
        </h2>
        <div className="max-h-[600px] space-y-2 overflow-y-auto pr-1">
          {diagnostics.map((d) => (
            <button
              key={d.diagnostic_id}
              type="button"
              onClick={() => setSelectedId(d.diagnostic_id)}
              className={`ng-transition w-full rounded-lg border p-3 text-left ${
                current?.diagnostic_id === d.diagnostic_id
                  ? "border-[var(--ng-hairline-strong)] bg-[var(--ng-raised)]"
                  : "border-[var(--ng-hairline)] bg-[var(--ng-bg)] hover:border-[var(--ng-hairline-strong)]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="mono text-xs font-medium text-[var(--ng-text)]">{d.task_name}</span>
                <StatusBadge
                  tone={d.severity === "critical" ? "critical" : "warning"}
                  label={d.category.replace("_", " ")}
                />
              </div>
              <p className="mt-2 line-clamp-2 text-xs text-[var(--ng-secondary)]">{d.summary}</p>
              <div className="mono mt-2 text-xs text-[var(--ng-muted)]">
                @ {formatMonotonicNs(d.created_at_ns)} · {d.diagnostic_mode}
              </div>
            </button>
          ))}
        </div>
      </section>

      {current && (
        <section aria-label="Selected diagnostic detail" className="space-y-4 rounded-xl border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ng-hairline)] pb-4">
            <div>
              <h2 className="text-base font-medium text-[var(--ng-text)]">
                {current.task_name} — {current.category.replace("_", " ")}
              </h2>
              <p className="mono mt-1 text-xs text-[var(--ng-muted)]">
                {current.diagnostic_id} · {current.source_id} ({current.source_kind}) · {current.diagnostic_mode} (advisory)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleExportMarkdown()}
                className="ng-transition inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--ng-hairline-strong)] bg-[var(--ng-raised)] px-3 text-xs font-medium text-[var(--ng-text)] hover:opacity-90"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                <span>Export post-mortem (.md)</span>
              </button>
              <StatusBadge
                tone={current.severity === "critical" ? "critical" : "warning"}
                label={current.severity.charAt(0).toUpperCase() + current.severity.slice(1)}
              />
            </div>
          </div>

          {exportMsg && (
            <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] px-3 py-2 text-xs text-[var(--ng-secondary)]">
              {exportMsg}
            </div>
          )}

          <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-[var(--ng-accent)]" strokeWidth={1.5} aria-hidden="true" />
                <span className="font-medium text-[var(--ng-text)]">Advisory executive brief</span>
                <span className="mono text-[var(--ng-muted)]">read-only · never alters scheduling</span>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--ng-secondary)]">
                  <input
                    type="checkbox"
                    checked={useLlm}
                    onChange={(e) => setUseLlm(e.target.checked)}
                    className="accent-[var(--ng-accent)]"
                  />
                  <span>Optional LLM (if API key set)</span>
                </label>
                <button
                  type="button"
                  disabled={busyBrief}
                  onClick={() => void handleGenerateBrief()}
                  className="ng-transition inline-flex h-8 items-center rounded-lg bg-[var(--ng-btn-primary-bg)] px-3 text-xs font-medium text-[var(--ng-btn-primary-text)] hover:opacity-90 disabled:opacity-50"
                >
                  {busyBrief ? "Generating..." : "Generate brief"}
                </button>
              </div>
            </div>
            {briefState && briefState.id === current.diagnostic_id && (
              <div className="mt-3 border-t border-[var(--ng-hairline)] pt-3">
                <div className="mono text-[11px] text-[var(--ng-accent)]">
                  Mode: {briefState.mode} {briefState.reason ? `· ${briefState.reason}` : ""}
                </div>
                <p className="mt-1.5 leading-relaxed text-[var(--ng-text)]">{briefState.brief}</p>
              </div>
            )}
          </div>

          <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4 text-sm leading-relaxed text-[var(--ng-text)]">
            {current.summary}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
              <h3 className="font-medium text-[var(--ng-text)]">Supporting measurements</h3>
              <pre className="mono mt-2 overflow-x-auto text-xs text-[var(--ng-secondary)]">
                {JSON.stringify(current.measurements, null, 2)}
              </pre>
            </div>
            <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
              <h3 className="font-medium text-[var(--ng-text)]">Historical comparison</h3>
              <pre className="mono mt-2 overflow-x-auto text-xs text-[var(--ng-secondary)]">
                {JSON.stringify(current.historical_comparison, null, 2)}
              </pre>
            </div>
          </div>

          <div>
            <h3 className="mb-2 font-medium text-[var(--ng-text)]">
              Ranked hypotheses (unconfirmed until verified on target)
            </h3>
            <div className="space-y-3">
              {current.hypotheses.map((h) => (
                <div key={h.rank} className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[var(--ng-text)]">
                      #{h.rank}: {h.title}
                    </span>
                    <StatusBadge
                      tone={h.likelihood === "high" ? "warning" : "info"}
                      label={`Likelihood: ${h.likelihood} (hypothesis)`}
                    />
                  </div>
                  <p className="mt-2 text-[var(--ng-secondary)]">{h.rationale}</p>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--ng-muted)]">
                    {h.verification_steps.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>

          {current.uncertainty_notes.length > 0 && (
            <div className="rounded-lg border border-[var(--ng-hairline)] bg-[var(--ng-bg)] p-4">
              <h3 className="font-medium text-[var(--ng-warn)]">Confidence and uncertainty notes</h3>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-[var(--ng-secondary)]">
                {current.uncertainty_notes.map((u, idx) => (
                  <li key={idx}>{u}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
