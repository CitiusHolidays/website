"use client";

import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getHistoryEntryKey } from "@/lib/portal/portalHistoryEntry";

const RESTORE_LIMIT_MS = 5000;
const TAKEOVER_EVENTS = ["wheel", "touchstart", "keydown", "pointerdown"] as const;

/**
 * Holds the page at `top` while it settles: a revealed page can show its rows, drop to its loading
 * state, then show them again, and the page being left can keep its own head for a moment. Scroll
 * anchoring would answer each of those by moving the page, so it is off until the restore ends.
 * Ends when the person scrolls or types, or after the time limit. Returns the cleanup.
 */
function restoreWhenTallEnough(top: number) {
  const { documentElement } = document;
  const stop = () => {
    observer.disconnect();
    clearTimeout(timer);
    documentElement.style.overflowAnchor = "";
    for (const type of TAKEOVER_EVENTS) {
      window.removeEventListener(type, stop);
    }
  };
  const attempt = () => {
    const tallEnough = documentElement.scrollHeight - window.innerHeight >= top;
    if (tallEnough && window.scrollY !== top) {
      window.scrollTo(0, top);
    }
  };
  documentElement.style.overflowAnchor = "none";
  const observer = new ResizeObserver(attempt);
  const timer = setTimeout(stop, RESTORE_LIMIT_MS);
  for (const type of TAKEOVER_EVENTS) {
    window.addEventListener(type, stop, { passive: true });
  }
  const panel = document.getElementById("portal-main");
  if (panel) {
    observer.observe(panel);
  }
  attempt();
  return stop;
}

/**
 * A new page opens at its top; Back and Forward return to where the person was. The browser and the
 * router do neither here: a page is one screen tall until its rows arrive, so the old position is
 * cut to zero, or carried into the next page by scroll anchoring. Changing filters or tabs keeps the
 * path, and so keeps the position.
 */
export function usePortalScrollPosition() {
  const pathname = usePathname();
  const lastPathRef = useRef(pathname);
  const [positions] = useState(() => new Map<string, number>());

  useEffect(() => {
    const remember = () => {
      const key = getHistoryEntryKey();
      if (key) {
        positions.set(key, window.scrollY);
      }
    };
    remember();
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, [positions]);

  useLayoutEffect(() => {
    if (lastPathRef.current === pathname) {
      return;
    }
    lastPathRef.current = pathname;
    const returnTo = positions.get(getHistoryEntryKey() ?? "") ?? 0;
    if (returnTo > 0) {
      return restoreWhenTallEnough(returnTo);
    }
    window.scrollTo(0, 0);
  }, [pathname, positions]);
}
