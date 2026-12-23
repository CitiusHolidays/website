import type { ReactNode } from "react";
import { PORTAL_Z } from "@/lib/portal/zIndex";

/**
 * The white panel every portal page sits in, shared by the workspace and its loading shell so both
 * have one geometry. From 1024px it is inset from the viewport beside the sidebar; below that it
 * fills the page between the phone header and the bottom bar. The page scrolls, not the panel, so the browser restores
 * the scroll position on Back; the edge is drawn on top so it stays put.
 */
export function PortalContentPanel({ children }: { children: ReactNode }) {
  return (
    <>
      <main
        className="portal-content-panel min-h-[calc(100dvh-var(--portal-chrome-height))] min-w-0 bg-portal-panel p-4 outline-none sm:p-6 lg:px-6 lg:pt-5 lg:pb-8"
        id="portal-main"
        tabIndex={-1}
      >
        {children}
      </main>
      <div aria-hidden="true" className={`portal-panel-edge ${PORTAL_Z.panelEdge}`} />
    </>
  );
}
