import { PORTAL_Z } from "@/lib/portal/zIndex";
import { PortalContentPanel } from "./PortalContentPanel";
import { PortalRememberedSidebar } from "./shell/PortalRememberedSidebar";

const RAIL_BLOCKS = ["home", "enquiries", "proposals", "jobs", "tickets", "operations", "finance"];
const PANEL_BLOCKS = ["w-36", "w-28", "w-32", "w-24"];

const BAR_BLOCKS = ["first", "second", "third", "fourth", "more"];

/**
 * Generic Staff Workspace shell streamed while portal auth resolves. It shares the content panel and
 * the sidebar width with `PortalShell`, so the authorized workspace replaces it without the frame
 * moving. It starts from the sidebar this browser drew last, and from rail plus area panel in a
 * browser without one. It carries no identity, role-derived navigation, counts, or CRM records.
 */
export default function PortalLoadingShell() {
  return (
    <div
      aria-busy="true"
      className="portal-shell relative flow-root min-h-screen overflow-x-clip bg-portal-canvas text-brand-dark"
      suppressHydrationWarning
    >
      <PortalRememberedSidebar />
      <span aria-live="polite" className="sr-only" role="status">
        Loading Citius Connect
      </span>

      <header className="flex h-[var(--portal-chrome-height)] items-center border-brand-border border-b px-3 sm:px-4 lg:hidden">
        <span className="font-semibold text-citius-blue text-sm">Citius Connect</span>
      </header>

      <div
        aria-hidden="true"
        className="fixed inset-y-0 left-0 hidden w-[var(--portal-sidebar-width)] lg:flex"
      >
        <div className="portal-loading-rail flex w-[var(--portal-rail-width)] flex-col items-center gap-3 pt-[11.25rem]">
          {RAIL_BLOCKS.map((block) => (
            <div className="h-10 w-12 rounded-lg bg-brand-dark/5" key={block} />
          ))}
        </div>
        <div className="portal-loading-pages space-y-5 px-3 pt-[4.5rem]">
          {PANEL_BLOCKS.map((width) => (
            <div className={`h-4 rounded bg-brand-dark/5 ${width}`} key={width} />
          ))}
        </div>
      </div>

      <PortalContentPanel>
        <div className="flex min-h-11 items-center justify-between gap-3 py-4">
          <div aria-hidden="true" className="h-7 w-48 rounded-lg bg-brand-dark/5" />
          <p className="text-brand-muted text-sm">Checking staff access…</p>
        </div>
        <div aria-hidden="true" className="space-y-3 border-brand-border border-t pt-4">
          <div className="h-10 w-72 max-w-full rounded-lg bg-brand-dark/5" />
          <div className="h-12 rounded-lg bg-brand-dark/5" />
          <div className="h-12 rounded-lg bg-brand-dark/5" />
          <div className="h-12 rounded-lg bg-brand-dark/5" />
          <div className="h-12 rounded-lg bg-brand-dark/5" />
        </div>
      </PortalContentPanel>

      <div
        aria-hidden="true"
        className={`portal-bottom-bar ${PORTAL_Z.chrome} border-brand-border border-t bg-portal-canvas lg:hidden`}
      >
        <div className="mx-auto flex h-full max-w-xl items-center justify-around px-1">
          {BAR_BLOCKS.map((block) => (
            <div className="h-9 w-12 rounded-lg bg-brand-dark/5" key={block} />
          ))}
        </div>
      </div>
    </div>
  );
}
