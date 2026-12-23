"use client";

import { Search } from "lucide-react";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { usePortalChrome } from "@/components/portal/portalChromeState";
import { Button } from "@/components/ui/application-button";
import { useModShortcutLabel } from "@/lib/portal/shortcutLabels";

/**
 * Opens the page's command palette. Each page registers its own, so the control keeps its place and
 * is disabled until one is there.
 */
export function PortalPhoneSearch() {
  const { commandSearch } = usePortalChrome();
  return (
    <Button
      {...commandSearch?.intent}
      aria-label="Search"
      className="portal-press grid size-11 place-items-center rounded-lg text-brand-muted transition-colors hover:bg-brand-dark/5 hover:text-brand-dark disabled:opacity-100"
      disabled={!commandSearch}
      onClick={commandSearch?.open}
      type="button"
    >
      <Search aria-hidden="true" size={18} strokeWidth={1.75} />
    </Button>
  );
}

/** The sidebar's search, which also names the keyboard shortcut. */
export function PortalSidebarSearch({ compact }: { compact: boolean }) {
  const { commandSearch } = usePortalChrome();
  const modShortcutLabel = useModShortcutLabel();
  const label = `Search commands (${modShortcutLabel})`;
  if (compact) {
    return (
      <PortalTooltip content={label}>
        <Button
          {...commandSearch?.intent}
          aria-label={label}
          className="portal-press grid size-11 place-items-center rounded-lg border border-portal-control bg-portal-panel text-brand-muted transition-colors hover:text-brand-dark disabled:opacity-100"
          disabled={!commandSearch}
          onClick={commandSearch?.open}
          type="button"
        >
          <Search aria-hidden="true" size={18} strokeWidth={1.75} />
        </Button>
      </PortalTooltip>
    );
  }
  return (
    <Button
      {...commandSearch?.intent}
      aria-label={label}
      className="portal-press flex min-h-9 pointer-coarse:min-h-11 w-full items-center gap-2 rounded-lg border border-portal-control bg-portal-panel px-2.5 text-brand-muted text-sm transition-colors hover:text-brand-dark disabled:opacity-100"
      disabled={!commandSearch}
      onClick={commandSearch?.open}
      type="button"
    >
      <Search aria-hidden="true" size={16} strokeWidth={1.75} />
      <span className="flex-1 text-left">Search</span>
      <kbd className="font-sans text-xs">{modShortcutLabel}</kbd>
    </Button>
  );
}
