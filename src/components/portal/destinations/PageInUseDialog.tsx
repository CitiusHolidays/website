"use client";

import Link from "next/link";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PanelHead, PortalPanel } from "@/components/portal/PortalPanel";
import { travellerAppHref } from "../travellerApp/travellerAppAddress";
import { type Guide, tripsLabel, usedBy } from "./destinationWords";

/** Why a page cannot be removed yet: the trips that use it, each a way to its own choice. */
export function PageInUseDialog({
  guide,
  onClose,
  open,
}: {
  guide: Guide;
  onClose: () => void;
  open: boolean;
}) {
  const { draft, trips } = guide;
  return (
    <PortalPanel onClose={onClose} open={open}>
      <PortalDialogContents open={open}>
        <PanelHead
          title={
            <>
              {draft.title} is used by {tripsLabel(guide)}
            </>
          }
        />
        <p className="shrink-0 text-pretty px-6 pt-5 pb-3 text-brand-muted text-sm max-sm:px-4">
          {usedBy(guide)}
        </p>
        {trips.length > 0 ? (
          <ul className="min-h-0 flex-1 divide-y divide-brand-border overflow-y-auto px-6 py-1.5 max-sm:px-4">
            {trips.map(({ clientName, jobCardId, jobCode }) => (
              <li key={jobCardId}>
                <Link
                  className="group flex min-h-11 flex-wrap items-baseline justify-between gap-x-4 py-2.5 text-sm"
                  href={travellerAppHref(jobCardId, "destination")}
                  prefetch={false}
                >
                  <span className="wrap-anywhere font-medium text-citius-blue group-hover:underline">
                    {clientName}
                  </span>
                  <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                    {jobCode}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
      </PortalDialogContents>
    </PortalPanel>
  );
}
