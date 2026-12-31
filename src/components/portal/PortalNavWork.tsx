"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useConvexAuth, useMutation } from "convex/react";
import { usePathname } from "next/navigation";
import { createContext, type ReactNode, use, useCallback, useLayoutEffect, useRef } from "react";
import { optionalRead, useOptionalRead } from "@/lib/portal/optionalConvexRead";
import { subscribePortalDestinationReady } from "@/lib/portal/portalDestinationReady";

const WORK_STATE = optionalRead(api.crm.navShortcuts.workState, {});

interface WorkState {
  complete: boolean;
  count: number;
  eventIds: Id<"notifications">[];
  newActivity: boolean;
}
interface Visit {
  href: string;
  ready: boolean;
  sent: boolean;
  snapshot: Id<"notifications">[] | null;
  viewerKey: string | null;
}
const WorkContext = createContext<{
  byHref: Record<string, WorkState>;
  startVisit: (href: string) => void;
  /** Who the server says is signed in, once it has said so. */
  viewerKey?: string;
}>({ byHref: {}, startVisit: () => undefined });

export function PortalNavWorkProvider({
  allowed,
  children,
}: {
  allowed?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const { isAuthenticated } = useConvexAuth();
  // The counts are an extra: when they are slow or fail, the menu shows none and the page stays.
  const { data: state } = useOptionalRead(WORK_STATE, Boolean(isAuthenticated && allowed));
  const acknowledge = useMutation(api.crm.navShortcuts.acknowledgeActivity);
  const stateRef = useRef(state);
  const visitRef = useRef<Visit>({
    href: pathname,
    ready: false,
    sent: false,
    snapshot: null,
    viewerKey: null,
  });
  const pathRef = useRef(pathname);
  const readyRef = useRef<string | null>(null);
  const acknowledgeVisit = useCallback(() => {
    const visit = visitRef.current;
    if (
      !visit.ready ||
      visit.sent ||
      visit.snapshot === null ||
      !visit.viewerKey ||
      visit.href !== pathRef.current
    ) {
      return;
    }
    visit.sent = true;
    if (!visit.snapshot.length) {
      return;
    }
    acknowledge({
      href: visit.href,
      notificationIds: visit.snapshot,
      viewerKey: visit.viewerKey,
    }).catch(() => {
      if (visitRef.current === visit) {
        visit.sent = false;
      }
    });
  }, [acknowledge]);

  useLayoutEffect(() => {
    const oldViewer = stateRef.current?.viewerKey;
    stateRef.current = state;
    const changedViewer = oldViewer !== undefined && oldViewer !== state?.viewerKey;
    if (pathRef.current !== pathname || changedViewer) {
      readyRef.current = null;
    }
    pathRef.current = pathname;
    if (visitRef.current.href !== pathname || changedViewer) {
      visitRef.current = {
        href: pathname,
        ready: false,
        sent: false,
        snapshot: null,
        viewerKey: null,
      };
    }
    const visit = visitRef.current;
    if (state && visit.snapshot === null) {
      visit.snapshot = state.byHref[visit.href]?.eventIds.slice() ?? [];
      visit.viewerKey = state.viewerKey;
    }
    acknowledgeVisit();
  }, [pathname, state, acknowledgeVisit]);

  useLayoutEffect(
    () =>
      subscribePortalDestinationReady((href) => {
        if (href !== pathRef.current) {
          return;
        }
        readyRef.current = href;
        if (href === visitRef.current.href) {
          visitRef.current.ready = true;
          acknowledgeVisit();
        }
      }),
    [acknowledgeVisit]
  );

  const startVisit = (href: string) => {
    const { current } = stateRef;
    visitRef.current = {
      href,
      ready: href === pathRef.current && readyRef.current === href,
      sent: false,
      snapshot: current?.byHref[href]?.eventIds.slice() ?? null,
      viewerKey: current?.viewerKey ?? null,
    };
    acknowledgeVisit();
  };
  return (
    <WorkContext value={{ byHref: state?.byHref ?? {}, startVisit, viewerKey: state?.viewerKey }}>
      {children}
    </WorkContext>
  );
}

export function usePortalNavWork() {
  return use(WorkContext);
}

function WorkloadCount({ state }: { state?: WorkState }) {
  // Nothing counted yet is not a number, and a placeholder would look like it is still loading.
  if (!state || state.count === 0) {
    return null;
  }
  let value: string | number;
  let label: string;
  if (state.complete) {
    value = state.count;
    label = `${state.count} work items need attention`;
  } else {
    value = `${state.count}+`;
    label = `At least ${state.count} work items need attention; more records have not been counted`;
  }
  return (
    // The page beside it states how many records its list has loaded, which is a different number.
    <span title={`Work to do, not the size of the list: ${label}`}>
      <span aria-hidden>{value}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function PortalNavWorkIndicator({
  hrefs,
  showCount = true,
}: {
  hrefs: string[];
  showCount?: boolean;
}) {
  const { byHref } = usePortalNavWork();
  const state = hrefs.length === 1 ? byHref[hrefs[0]] : undefined;
  const newActivity = hrefs.some((href) => byHref[href]?.newActivity);
  const count = showCount && state && state.count > 0 ? state.count : null;
  if (!newActivity && count === null) {
    return null;
  }
  return (
    <span className="ms-auto inline-flex shrink-0 items-center gap-2 ps-2 text-brand-muted text-sm tabular-nums">
      <WorkloadCount state={showCount ? state : undefined} />
      {newActivity ? (
        <span>
          <span aria-hidden className="block size-1.5 rounded-full bg-citius-blue" />
          <span className="sr-only">New activity</span>
        </span>
      ) : null}
    </span>
  );
}
