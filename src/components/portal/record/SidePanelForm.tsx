// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { PortalForm } from "@/components/portal/PortalForm";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { OFFLINE_MESSAGE, useOffline } from "@/components/portal/travellerApp/useOffline";
import { Button } from "@/components/ui/application-button";
import { errorWords } from "@/lib/portal/errorWords";
import { RecordDrawer } from "./RecordDrawer";

/** Nothing has the focus on the server. */
const focusedElement = () => globalThis.document?.activeElement ?? null;

/**
 * A short form in the side panel, where records open too. `save` runs once per press; what it
 * refuses shows beside the button and nothing typed is lost.
 */
export function SidePanelForm({
  children,
  danger = false,
  focusAfter,
  help,
  onClose,
  open,
  save,
  saveLabel,
  savingLabel,
  title,
  unsaved,
}: {
  children: ReactNode;
  /** The button takes something away. */
  danger?: boolean;
  /**
   * What gets the focus when the panel closes, before the button that opened it: the thing that was
   * saved, or what took its place. `saved` is false after a cancel.
   */
  focusAfter?: (saved: boolean) => HTMLElement | null;
  help?: ReactNode;
  onClose: () => void;
  open: boolean;
  /** Left out when there is nothing this person may save: then it only shows, and closes. */
  save?: () => Promise<void>;
  saveLabel: string;
  savingLabel: string;
  title: string;
  unsaved: boolean;
}) {
  const titleId = useId();
  const popupRef = useRef<HTMLDivElement>(null);
  // What had the focus when the panel opened gets it back.
  const [opener] = useState(focusedElement);
  const saved = useRef(false);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  const offline = useOffline();
  const covered = usePortalConfirmActive();
  const guard = useUnsavedChangesGuard({
    busy: () => working.current,
    close: onClose,
    open,
    popupRef,
    unsaved,
  });
  const submit = async () => {
    if (working.current || !save) {
      return;
    }
    if (offline) {
      setRefused(OFFLINE_MESSAGE);
      return;
    }
    working.current = true;
    setBusy(true);
    setRefused("");
    try {
      await save();
      saved.current = true;
      onClose();
    } catch (cause) {
      setRefused(errorWords(cause) || "This could not be saved. Try again.");
    }
    working.current = false;
    setBusy(false);
  };
  const label = busy ? savingLabel : saveLabel;
  return (
    <RecordDrawer
      covered={covered}
      finalFocus={() =>
        focusAfter?.(saved.current) ??
        (opener instanceof HTMLElement && opener.isConnected
          ? opener
          : document.querySelector<HTMLElement>("main"))
      }
      onRequestClose={guard.requestClose}
      open={open}
      popupRef={popupRef}
      titleId={titleId}
    >
      <PortalForm
        aria-busy={busy || undefined}
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-brand-border border-b py-4 pr-3 pl-5">
          <div className="min-w-0 pt-1">
            <h2
              className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight"
              id={titleId}
            >
              {title}
            </h2>
            {help ? <p className="mt-1 text-pretty text-brand-muted text-sm">{help}</p> : null}
          </div>
          <Button
            aria-label="Close"
            className="portal-record-icon-btn"
            disabled={busy}
            onClick={guard.requestClose}
            type="button"
          >
            <X aria-hidden size={18} />
          </Button>
        </div>
        <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto px-5 py-5">
          {children}
        </div>
        <div className="grid shrink-0 gap-3 border-brand-border border-t px-5 py-4">
          {refused ? (
            <p className="portal-form-alert" role="alert">
              {refused}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 max-sm:*:flex-1">
            <Button
              className="portal-small-btn"
              disabled={busy}
              onClick={guard.requestClose}
              type="button"
            >
              {save ? "Cancel" : "Close"}
            </Button>
            {save ? (
              <Button
                aria-busy={busy || undefined}
                className={danger ? "portal-danger-btn" : "portal-primary-btn"}
                disabled={busy}
                type="submit"
              >
                {busy ? <Loader2 aria-hidden className="animate-spin" size={15} /> : null}
                {label}
              </Button>
            ) : null}
          </div>
        </div>
      </PortalForm>
    </RecordDrawer>
  );
}
