export function formatNsAsMs(ns: number | null | undefined, digits = 2): string {
  if (ns === null || ns === undefined || Number.isNaN(ns)) return "Unavailable";
  return `${(ns / 1_000_000).toFixed(digits)} ms`;
}

export function formatNsAsUs(ns: number | null | undefined): string {
  if (ns === null || ns === undefined || Number.isNaN(ns)) return "Unavailable";
  return `${(ns / 1_000).toFixed(1)} µs`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return "Unavailable";
  if (bytes < 1024) return `${bytes.toFixed(0)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

export function formatPercent(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "Unavailable";
  return `${val.toFixed(1)}%`;
}

export function formatMonotonicNs(ns: number | null | undefined): string {
  if (ns === null || ns === undefined || Number.isNaN(ns)) return "Unavailable";
  return `${(ns / 1_000_000_000).toFixed(4)} s`;
}

export function formatMeasurement(val: number | null | undefined, unit: string): string {
  if (val === null || val === undefined || Number.isNaN(val)) return "Unavailable";
  if (unit === "ns") return formatNsAsMs(val, 2);
  if (unit === "bytes") return formatBytes(val);
  if (unit === "percent") return formatPercent(val);
  return `${val.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit === "none" ? "" : unit}`.trim();
}
