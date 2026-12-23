"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { preloadPageCode } from "@/components/portal/shell/portalNavIntent";
import { browserSavesData, fetchWhenQuiet, pageIsLeaving } from "@/lib/portal/lateCode";
import { pageAbout, pagesOnScreen, whenPageChanges } from "@/lib/portal/linkPrefetch";

const INTENT_EVENTS = ["pointerover", "focusin", "touchstart"] as const;

/**
 * Portal links carry `prefetch={false}`, save those whose page costs a few KB (`PortalMenuLink`,
 * `RecordOpener`): a page that is opening does not also download other pages' code. That comes when a
 * person points at a link, focuses or touches it. Once the page is quiet, every link on screen has its
 * page fetched, as Next itself would, new rows and scrolled ones included.
 */
export function usePortalLinkPrefetch() {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (browserSavesData()) {
      return;
    }
    let last: string | null = null;
    const onIntent = ({ target }: Event) => {
      const page = pageAbout(target);
      if (page && page !== last) {
        router.prefetch(page);
        preloadPageCode(page);
      }
      last = page;
    };
    const onClick = ({ target }: Event) => {
      if (pageAbout(target)) {
        pageIsLeaving();
      }
    };
    for (const name of INTENT_EVENTS) {
      document.addEventListener(name, onIntent, { passive: true });
    }
    document.addEventListener("click", onClick, { capture: true, passive: true });
    return () => {
      for (const name of INTENT_EVENTS) {
        document.removeEventListener(name, onIntent);
      }
      document.removeEventListener("click", onClick, { capture: true });
    };
  }, [router]);

  useEffect(() => {
    const fetched = new Set<string>();
    const fetchShown = () => {
      for (const page of pagesOnScreen()) {
        if (!fetched.has(page)) {
          fetched.add(page);
          router.prefetch(page);
        }
      }
    };
    let left = false;
    let stopWatching: (() => void) | undefined;
    const stopWaiting = fetchWhenQuiet({
      ahead: () => {
        if (!left && window.location.pathname === pathname) {
          fetchShown();
          stopWatching = whenPageChanges(fetchShown);
        }
        return Promise.resolve();
      },
    });
    return () => {
      left = true;
      stopWaiting();
      stopWatching?.();
    };
  }, [pathname, router]);
}
