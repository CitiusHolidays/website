// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2 } from "lucide-react";
import { type FormEvent, type ReactNode, type RefObject, useRef } from "react";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import { PortalForm } from "@/components/portal/PortalForm";
import { PanelHead, PortalPanel } from "@/components/portal/PortalPanel";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import type { Answer } from "@/components/portal/useAnswerInView";
import { Button } from "@/components/ui/application-button";
import { ControlledDialogClose } from "@/components/ui/application-dialog";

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
  unsaved = false,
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
  onSubmit: () => Answer;
  open: boolean;
  submitDisabled?: boolean;
  submitLabel: string;
  title: string;
  /** Something was chosen or typed here that closing would lose. */
  unsaved?: boolean;
  wide?: boolean;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  const { allowClose } = useUnsavedChangesGuard({
    busy: () => busy,
    close: onClose,
    open,
    popupRef,
    unsaved,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    return busy || submitDisabled ? undefined : onSubmit();
  };
  return (
    <PortalPanel
      allowClose={allowClose}
      busy={busy}
      finalFocus={finalFocus}
      initialFocus={initialFocus}
      onClose={onClose}
      open={open}
      popupRef={popupRef}
      popupRender={<PortalForm aria-busy={busy || undefined} onSubmit={submit} saving={busy} />}
      wide={wide}
    >
      <PortalDialogContents open={open}>
        <PanelHead title={title} />
        <div className="min-h-0 flex-1 overflow-y-auto p-6 max-sm:px-4 max-sm:py-5">
          {help ? <div className="mb-5 text-pretty text-brand-muted text-sm">{help}</div> : null}
          {children}
        </div>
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
    </PortalPanel>
  );
}
