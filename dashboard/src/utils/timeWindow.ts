export type TimeWindowId = "1m" | "5m" | "15m" | "all";

export const TIME_WINDOW_OPTIONS: Array<{ id: TimeWindowId; label: string; ns: number | null }> = [
  { id: "1m", label: "Last 1m", ns: 60_000_000_000 },
  { id: "5m", label: "Last 5m", ns: 300_000_000_000 },
  { id: "15m", label: "Last 15m", ns: 900_000_000_000 },
  { id: "all", label: "All", ns: null },
];

export function filterByMonotonicWindow<T>(
  items: T[],
  windowId: TimeWindowId,
  getTsNs: (item: T) => number
): T[] {
  const opt = TIME_WINDOW_OPTIONS.find((o) => o.id === windowId);
  if (!opt || opt.ns === null || items.length === 0) {
    return items;
  }
  let maxTs = 0;
  for (const item of items) {
    const ts = getTsNs(item);
    if (ts > maxTs) maxTs = ts;
  }
  const cutoff = maxTs - opt.ns;
  return items.filter((item) => getTsNs(item) >= cutoff);
}
