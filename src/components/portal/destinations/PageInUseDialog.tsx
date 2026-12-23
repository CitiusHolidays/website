"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  ControlledDialogClose,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";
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
    <ControlledDialog
      backdropClassName="portal-entity-modal-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      onOpenChange={(next: boolean) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      popupClassName="portal-shell portal-dialog motion-reduce-spatial pointer-events-auto relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal"
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents open={open}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
          <div className="min-w-0 pt-1">
            <ControlledDialogTitle className="wrap-anywhere text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
              {draft.title} is used by {tripsLabel(guide)}
            </ControlledDialogTitle>
            <p className="mt-1 text-pretty text-brand-muted text-sm">{usedBy(guide)}</p>
          </div>
          <ControlledDialogClose
            render={
              <Button aria-label="Close dialog" className="portal-record-icon-btn" type="button" />
            }
          >
            <X aria-hidden="true" size={18} />
          </ControlledDialogClose>
        </div>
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
    </ControlledDialog>
  );
}
