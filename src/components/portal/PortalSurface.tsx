"use client";

import { useLayoutEffect } from "react";

/**
 * Marks the document while a portal route is on screen, so overlays mounted in <body> get the portal
 * tokens. This is an effect, not a :has(.portal-shell) selector, because Cache Components keeps the
 * previous route mounted but hidden: the selector would keep matching on public pages, while a hidden
 * route's effects are cleaned up.
 */
export function PortalSurface() {
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.portal = "";
    return () => {
      delete root.dataset.portal;
    };
  }, []);
  return null;
}
