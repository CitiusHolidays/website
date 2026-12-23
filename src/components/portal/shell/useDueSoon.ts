import { api } from "@convex/_generated/api";
import { useConvex } from "convex/react";
import { useEffect, useSyncExternalStore } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { usePortalNavWork } from "@/components/portal/PortalNavWork";
import { viewerScope } from "@/components/portal/workspace/useRowsDuringSearch";
import {
  closeDueSoonPage,
  type DueSoonHeld,
  dueSoonHeld,
  dueSoonPageShown,
  openDueSoonPage,
  returnToDueSoon,
  showDueSoon,
  subscribeDueSoon,
} from "@/lib/portal/dueSoonReads";
import {
  getPortalPerformanceTarget,
  subscribePortalFirstContent,
} from "@/lib/portal/navigationPerformance";

const NOTHING_READ: DueSoonHeld = { failed: false, viewer: null };

/** The rows as last read, for the section while it is on screen. */
export function useDueSoon(today: string) {
  const convex = useConvex();
  const { viewerKey } = usePortalNavWork();
  const access = usePortalServerAccess();
  const viewer = viewerKey === undefined ? null : JSON.stringify([viewerKey, viewerScope(access)]);
  const held = useSyncExternalStore(subscribeDueSoon, dueSoonHeld, dueSoonHeld);
  useEffect(() => {
    if (viewer === null) {
      return;
    }
    return showDueSoon({
      day: today,
      read: (referenceDate) => convex.query(api.crm.navShortcuts.dueSoon, { referenceDate }),
      viewer,
    });
  }, [convex, today, viewer]);
  return viewer !== null && held.viewer === viewer ? held : NOTHING_READ;
}

/** Tells Due soon when it may read. The shell calls it: the section itself comes and goes. */
export function useDueSoonOccasions(pathname: string) {
  useEffect(() => {
    const handleReturn = () => {
      if (document.visibilityState !== "hidden") {
        returnToDueSoon();
      }
    };
    const stopList = subscribePortalFirstContent(dueSoonPageShown);
    document.addEventListener("visibilitychange", handleReturn);
    window.addEventListener("focus", handleReturn);
    return () => {
      stopList();
      document.removeEventListener("visibilitychange", handleReturn);
      window.removeEventListener("focus", handleReturn);
    };
  }, []);
  useEffect(() => {
    openDueSoonPage(pathname, getPortalPerformanceTarget(pathname));
    return closeDueSoonPage;
  }, [pathname]);
}
