import type { PageId } from "../types";

export const PAGE_ROUTES: Record<PageId, string> = {
  landing: "/",
  overview: "/overview",
  performance: "/performance",
  observatory: "/observatory",
  timeline: "/timeline",
  anomalies: "/anomalies",
  diagnostics: "/diagnostics",
  processes: "/processes",
  config: "/config",
};

export function pathFromPage(page: PageId): string {
  return PAGE_ROUTES[page] ?? "/";
}

export function pageFromPath(pathname: string): PageId {
  const normalized = pathname.replace(/\/+$/, "") || "/";
  if (normalized === "/" || normalized === "/home") {
    return "landing";
  }
  const entry = (Object.entries(PAGE_ROUTES) as Array<[PageId, string]>).find(
    ([, route]) => route === normalized
  );
  return entry ? entry[0] : "landing";
}
