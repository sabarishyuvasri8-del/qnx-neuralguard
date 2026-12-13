import { useId, useState } from "react";
import { HelpCircle, Radio } from "lucide-react";
import type { OverviewResponse } from "../types";

export function NeuralGuardLogo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="28" height="28" rx="8" fill="var(--ng-btn-primary-bg)" />
      <path
        d="M16 6.2L24 9.6V15.5C24 20.4 20.6 24.4 16 25.8C11.4 24.4 8 20.4 8 15.5V9.6L16 6.2Z"
        stroke="var(--ng-btn-primary-text)"
        strokeWidth="1.6"
        strokeLinejoin="round"
        opacity="0.95"
      />
      <path
        d="M10.5 16H13L14.8 12.6L17.2 19.4L19 16H21.5"
        stroke="var(--ng-btn-primary-text)"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="9.8" r="1" fill="var(--ng-btn-primary-text)" />
    </svg>
  );
}

export function StatusBadge({
  tone,
  label,
}: {
  tone: "ok" | "warning" | "critical" | "info" | "muted";
  label: string;
}) {
  const dotColor: Record<string, string> = {
    ok: "bg-[var(--ng-ok)]",
    warning: "bg-[var(--ng-warn)]",
    critical: "bg-[var(--ng-crit)]",
    info: "bg-[var(--ng-accent)]",
    muted: "bg-[var(--ng-muted)]",
  };

  return (
    <span className="inline-flex items-center gap-2 rounded border border-[var(--ng-hairline)] bg-[var(--ng-raised)] px-2 py-1 text-xs font-normal text-[var(--ng-text)]">
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor[tone]}`} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function Toggletip({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const tipId = useId();

  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => setOpen(false)}
        className="ng-transition inline-flex h-6 w-6 items-center justify-center rounded text-[var(--ng-muted)] hover:bg-[var(--ng-raised)] hover:text-[var(--ng-text)]"
      >
        <HelpCircle className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
      </button>
      {open && (
        <span
          id={tipId}
          role="tooltip"
          className="absolute bottom-full left-1/2 z-30 mb-2 w-64 -translate-x-1/2 rounded-lg border border-[var(--ng-hairline-strong)] bg-[var(--ng-surface)] p-3 text-xs font-normal text-[var(--ng-text)] shadow-sm"
        >
          {text}
        </span>
      )}
    </span>
  );
}

export function MetricCard({
  label,
  value,
  subvalue,
  unitHint,
  tooltip,
  tone = "neutral",
}: {
  label: string;
  value: string;
  subvalue?: string;
  unitHint?: string;
  tooltip?: string;
  tone?: "neutral" | "ok" | "warning" | "critical";
}) {
  const accentDot =
    tone === "critical"
      ? "bg-[var(--ng-crit)]"
      : tone === "warning"
        ? "bg-[var(--ng-warn)]"
        : tone === "ok"
          ? "bg-[var(--ng-ok)]"
          : null;

  return (
    <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-6">
      <div className="flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-normal text-[var(--ng-secondary)]">
          {accentDot && <span className={`h-1.5 w-1.5 rounded-full ${accentDot}`} aria-hidden="true" />}
          {label}
        </span>
        {tooltip && <Toggletip label={`Explain ${label}`} text={tooltip} />}
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="mono text-[22px] leading-none font-medium text-[var(--ng-text)]">{value}</span>
        {unitHint && <span className="text-xs text-[var(--ng-muted)]">{unitHint}</span>}
      </div>
      {subvalue && <p className="mt-2 text-xs text-[var(--ng-muted)]">{subvalue}</p>}
    </div>
  );
}

export function EmptyState({
  title,
  detail,
}: {
  title: string;
  detail: string;
}) {
  return (
    <div className="rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] p-8 text-center">
      <Radio className="mx-auto h-6 w-6 text-[var(--ng-muted)]" strokeWidth={1.5} aria-hidden="true" />
      <h3 className="mt-3 text-sm font-medium text-[var(--ng-text)]">{title}</h3>
      <p className="mx-auto mt-1 max-w-md text-xs text-[var(--ng-secondary)]">{detail}</p>
    </div>
  );
}

export function ProvenanceBanner({
  qnxConnected,
  primarySource,
}: {
  qnxConnected: boolean;
  primarySource?: OverviewResponse["primary_source"];
}) {
  if (qnxConnected) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-4 py-3 text-xs text-[var(--ng-text)]">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ng-ok)]" aria-hidden="true" />
          <span className="font-medium">QNX 8.0 target telemetry active</span>
          <span className="text-[var(--ng-secondary)]">
            {primarySource
              ? `Streaming from ${primarySource.source_id} · QNX ${primarySource.qnx_version ?? "8.0.0"} (${primarySource.target_arch ?? "QEMU_virt"})`
              : "Receiving live measurements from instrumented QNX binary"}
          </span>
        </div>
      </div>
    );
  }

  if (primarySource?.source_kind === "qnx_target") {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-4 py-3 text-xs text-[var(--ng-text)]">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-[var(--ng-ok)]" aria-hidden="true" />
          <span className="font-medium">QNX 8.0 target telemetry loaded</span>
          <span className="text-[var(--ng-secondary)]">
            {primarySource.source_id} · QNX {primarySource.qnx_version ?? "8.0.0"} ({primarySource.target_arch ?? "QEMU_virt"}) · TCP stream closed after run
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-[var(--ng-hairline)] bg-[var(--ng-surface)] px-4 py-3 text-xs text-[var(--ng-secondary)]">
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-[var(--ng-accent)]" aria-hidden="true" />
        <span>
          Listening for QNX 8.0 target TCP stream on{" "}
          <span className="mono text-[var(--ng-text)]">127.0.0.1:9100</span>
        </span>
      </div>
    </div>
  );
}
