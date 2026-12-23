// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2, X } from "lucide-react";
import type { FormEvent, ReactNode, RefObject } from "react";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PortalForm } from "@/components/portal/PortalForm";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  ControlledDialogClose,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import { PORTAL_Z } from "@/lib/portal/zIndex";

/** The frame of this part's dialogs: a question, what it means, and one filled button. */
export function PlanDialog({
  busy,
  children,
  closeLabel,
  error,
  finalFocus,
  help,
  initialFocus,
  onClose,
  onSubmit,
  open,
  submitDisabled = false,
  submitLabel,
  title,
  wide = false,
}: {
  busy: boolean;
  children: ReactNode;
  closeLabel: string;
  /** What the server refused, beside the buttons. */
  error: string | null;
  /** Where the focus goes when the button that opened this is gone. Empty: back to that button. */
  finalFocus?: RefObject<HTMLElement | null>;
  help: ReactNode;
  initialFocus?: RefObject<HTMLElement | null>;
  onClose: () => void;
  onSubmit: () => void;
  open: boolean;
  submitDisabled?: boolean;
  submitLabel: string;
  title: string;
  wide?: boolean;
}) {
  const confirmActive = usePortalConfirmActive();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!(busy || submitDisabled)) {
      onSubmit();
    }
  };
  return (
    <ControlledDialog
      backdropClassName="portal-entity-modal-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      closeDisabled={confirmActive || busy}
      initialFocus={initialFocus}
      modal={!confirmActive}
      onOpenChange={(next: boolean) => {
        if (!next) {
          onClose();
        }
      }}
      open={open}
      popupClassName={`portal-shell portal-dialog motion-reduce-spatial pointer-events-auto relative flex max-h-[90vh] w-full flex-col overflow-hidden overscroll-contain rounded-xl border border-brand-border bg-white shadow-portal max-sm:fixed max-sm:inset-0 max-sm:h-[100dvh] max-sm:max-h-[100dvh] max-sm:max-w-none max-sm:rounded-none max-sm:border-0 ${wide ? "max-w-3xl" : "max-w-xl"}`}
      popupFinalFocus={finalFocus}
      popupRender={<PortalForm aria-busy={busy || undefined} onSubmit={submit} />}
      triggerless
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal} grid place-items-center p-4 sm:p-6`}
    >
      <PortalDialogContents open={open}>
        <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b py-4 pr-3 pl-6 max-sm:pr-2 max-sm:pl-4">
          <div className="min-w-0 pt-1">
            <ControlledDialogTitle className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
              {title}
            </ControlledDialogTitle>
            <div className="mt-1 text-pretty text-brand-muted text-sm">{help}</div>
          </div>
          <ControlledDialogClose
            render={
              <Button
                aria-label="Close dialog"
                className="portal-record-icon-btn"
                disabled={busy}
                type="button"
              />
            }
          >
            <X aria-hidden="true" size={18} />
          </ControlledDialogClose>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-6 max-sm:px-4 max-sm:py-5">{children}</div>
        <div className="shrink-0 border-brand-border border-t bg-white px-6 py-3 max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
          {error ? (
            <p className="mb-2.5 text-portal-danger text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 max-sm:grid max-sm:grid-cols-2">
            <ControlledDialogClose
              render={<Button className="portal-outline-btn" disabled={busy} type="button" />}
            >
              {closeLabel}
            </ControlledDialogClose>
            <Button
              aria-busy={busy || undefined}
              className="portal-primary-btn gap-2 disabled:opacity-60"
              disabled={busy || submitDisabled}
              type="submit"
            >
              {busy ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
              {submitLabel}
            </Button>
          </div>
        </div>
      </PortalDialogContents>
    </ControlledDialog>
  );
}
