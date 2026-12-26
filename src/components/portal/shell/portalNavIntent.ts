import type { SyntheticEvent } from "react";
import { jobCardPageCode } from "@/components/portal/jobCard/jobCardPageCode";
import { preloadPortalView } from "@/components/portal/workspace/portalLazyViews";
import { browserSavesData } from "@/lib/portal/lateCode";
import {
  getPortalPerformanceTarget,
  markPortalNavigationStart,
  trackPortalNavigationPreload,
} from "@/lib/portal/navigationPerformance";
import type { PortalNavGroup } from "@/lib/portal/portalNavAreas";
import { getPortalViewComponentForHref } from "@/lib/portal/portalRouteManifest";

const ignoreAsyncError = (): void => undefined;

function preloadPortalNavigationHref(href: string, prefetchRoute?: (href: string) => void) {
  const component = getPortalViewComponentForHref(href);
  if (!component || browserSavesData()) {
    return;
  }
  prefetchRoute?.(href);
  const preload = preloadPortalView(component);
  const target = getPortalPerformanceTarget(href);
  if (target) {
    trackPortalNavigationPreload(target, preload);
  }
  preload.catch(ignoreAsyncError);
}

const JOB_CARD_PAGE = /^\/portal\/job-cards\/[^/]+$/;

/** The code of the page behind a link anywhere in the portal, for a person who points at it. */
export function preloadPageCode(page: string) {
  const [path] = page.split("?", 1);
  if (JOB_CARD_PAGE.test(path)) {
    jobCardPageCode.ahead();
  } else {
    preloadPortalNavigationHref(path);
  }
}

/** Pointing at a group is intent to open one of its pages, so all of them start loading. */
export function preloadPortalNavigationGroup(
  group: PortalNavGroup,
  prefetchRoute: (href: string) => void
) {
  for (const item of group.items) {
    preloadPortalNavigationHref(item.href, prefetchRoute);
  }
}

export function preloadPortalNavigationTarget(event: SyntheticEvent<HTMLAnchorElement>) {
  preloadPortalNavigationHref(event.currentTarget.getAttribute("href") ?? "");
}

export function markPortalNavigationTarget(href: string) {
  const target = getPortalPerformanceTarget(href);
  if (target) {
    markPortalNavigationStart(target);
  }
}
