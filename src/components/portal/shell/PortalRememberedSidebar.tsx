"use client";

import { useLayoutEffect, useRef } from "react";
import { PORTAL_SIDEBAR_COOKIE } from "@/lib/portal/portalNavPersistence";

/** Accepts only the two words that differ from the default. */
const FORM_IN_COOKIE = new RegExp(`(?:^|; )${PORTAL_SIDEBAR_COOKIE}=(rail|plain)(?:;|$)`);
const DRAW_REMEMBERED_SIDEBAR = `{const form=document.cookie.match(${FORM_IN_COOKIE})?.[1];if(form)document.currentScript.parentElement.dataset.sidebar=form}`;

/**
 * Gives the loading shell around it the sidebar this browser drew last. The shell is prerendered, so
 * only the browser can read the cookie in time: the script runs while the HTML is parsed, before the
 * first paint. A shell drawn by a navigation inside the app runs no scripts, and uses the effect.
 */
export function PortalRememberedSidebar() {
  const ref = useRef<HTMLScriptElement>(null);
  useLayoutEffect(() => {
    const form = document.cookie.match(FORM_IN_COOKIE)?.[1];
    const shell = ref.current?.parentElement;
    if (form && shell) {
      shell.dataset.sidebar = form;
    }
  }, []);
  return (
    <script
      // biome-ignore lint/security/noDangerouslySetInnerHtml: a constant script with no input.
      dangerouslySetInnerHTML={{ __html: DRAW_REMEMBERED_SIDEBAR }}
      ref={ref}
      suppressHydrationWarning
      type={"window" in globalThis ? "text/plain" : "text/javascript"}
    />
  );
}
