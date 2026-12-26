"use client";

import type { ReactElement, ReactNode } from "react";
import { Tooltip as BaseTooltip } from "@/components/ui/foundation/base";
import { PORTAL_Z } from "@/lib/portal/zIndex";

/** Tooltips under it are one group: once the first has opened, its neighbour opens at once. */
export function PortalTooltipGroup({ children }: { children: ReactNode }) {
  return (
    <BaseTooltip.Provider delay={600} timeout={400}>
      {children}
    </BaseTooltip.Provider>
  );
}

export function PortalTooltip({
  children,
  content,
}: {
  children: ReactElement;
  content: ReactNode;
}) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner collisionPadding={8} side="top" sideOffset={6}>
          <BaseTooltip.Popup
            className={`${PORTAL_Z.dropdown} portal-tip motion-reduce-spatial max-w-64 rounded-lg bg-brand-dark px-2.5 py-1.5 text-center text-white text-xs shadow-portal`}
          >
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  );
}
