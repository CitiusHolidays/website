import { PORTAL_ROUTES } from "@/lib/portal/portalRouteManifest";

export interface ResolvedPortalRoute {
  params: Record<string, string>;
  view: string;
}

const STATIC_PATH_TO_VIEW = new Map<string, string>([
  ["/portal", "dashboard"],
  ["/portal/", "dashboard"],
  ["/portal/accounts/job-cards", "accounts-job-cards"],
]);

for (const routeKey of Object.keys(PORTAL_ROUTES)) {
  const path = routeKey === "dashboard" ? "/portal" : `/portal/${routeKey}`;
  if (!STATIC_PATH_TO_VIEW.has(path)) {
    STATIC_PATH_TO_VIEW.set(path, routeKey);
  }
}

const DETAIL_ROUTE_PATTERNS: ReadonlyArray<{
  paramName: string;
  pattern: RegExp;
  view: string;
}> = [
  { paramName: "id", pattern: /^\/portal\/queries\/([^/]+)\/?$/, view: "queries" },
  { paramName: "id", pattern: /^\/portal\/proposals\/([^/]+)\/?$/, view: "proposals" },
  { paramName: "id", pattern: /^\/portal\/job-cards\/([^/]+)\/?$/, view: "job-cards" },
  { paramName: "id", pattern: /^\/portal\/travellers\/([^/]+)\/?$/, view: "travellers" },
];

/**
 * Resolves a portal pathname into its Next `PathParamsContext` params and `PortalWorkspace` view.
 * Falls back to the initial view when a route is outside the static manifest.
 */
export function resolvePortalRoute(pathname: string, fallbackView: string): ResolvedPortalRoute {
  const normalized =
    pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
  const staticView = STATIC_PATH_TO_VIEW.get(normalized);
  if (staticView) {
    return { params: {}, view: staticView };
  }
  for (const detail of DETAIL_ROUTE_PATTERNS) {
    const match = normalized.match(detail.pattern);
    if (match?.[1]) {
      return {
        params: { [detail.paramName]: decodeURIComponent(match[1]) },
        view: detail.view,
      };
    }
  }
  return { params: {}, view: fallbackView };
}

/**
 * Behind and ahead of a page stands nothing of an earlier one, so no step can lead there. `behind` is the
 * page that the person came from, for a walk that goes back to it.
 */
export function startAt(address: string, behind = address) {
  window.history.replaceState(null, "", behind);
  window.history.pushState(null, "", address);
}
