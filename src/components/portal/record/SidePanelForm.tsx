// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { Loader2 } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { PanelHead, PortalPanel } from "@/components/portal/PortalPanel";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { OFFLINE_MESSAGE, useOffline } from "@/components/portal/travellerApp/useOffline";
import { Button } from "@/components/ui/application-button";
import { ControlledDialogClose } from "@/components/ui/application-dialog";
import { errorWords } from "@/lib/portal/errorWords";

/** Nothing has the focus on the server. */
const focusedElement = () => globalThis.document?.activeElement ?? null;

const FIRST_FIELD = "input, select, textarea";

/**
 * A short form in the side panel (`PortalPanel`), over the record or page it belongs to. `save` runs once per press; what it
 * refuses shows beside the button and nothing typed is lost.
 */
export function SidePanelForm({
  children,
  danger = false,
  focusAfter,
  fromMenu = false,
  help,
  onClose,
  open,
  readFirst = false,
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
  /** A menu opens it: the menu gives the focus back to its own button first, so the panel waits for that. */
  fromMenu?: boolean;
  help?: ReactNode;
  onClose: () => void;
  open: boolean;
  /** There is something to read before the first field, so the panel takes the focus and not the field. */
  readFirst?: boolean;
  /** Left out when there is nothing this person may save: then it only shows, and closes. */
  save?: () => Promise<void>;
  saveLabel: string;
  savingLabel: string;
  title: string;
  unsaved: boolean;
}) {
  const popupRef = useRef<HTMLDivElement>(null);
  // What had the focus when the panel opened gets it back.
  const [opener] = useState(focusedElement);
  const saved = useRef(false);
  const focusAfterRef = useRef(focusAfter);
  useLayoutEffect(() => {
    focusAfterRef.current = focusAfter;
  }, [focusAfter]);
  // One function for the whole life of the form: the panel starts over when it gets another.
  const [finalFocus] = useState(
    () => () =>
      focusAfterRef.current?.(saved.current) ??
      (opener instanceof HTMLElement && opener.isConnected
        ? opener
        : document.querySelector<HTMLElement>("main"))
  );
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState("");
  const offline = useOffline();
  const { allowClose } = useUnsavedChangesGuard({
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
  const firstStop = () =>
    (readFirst ? null : popupRef.current?.querySelector<HTMLElement>(FIRST_FIELD)) ??
    popupRef.current;
  return (
    <PortalPanel
      allowClose={allowClose}
      busy={busy}
      finalFocus={finalFocus}
      initialFocus={firstStop}
      onClose={onClose}
      open={open}
      popupRef={popupRef}
      popupRender={
        <PortalForm
          aria-busy={busy || undefined}
          onSubmit={(event) => {
            event.preventDefault();
            return submit();
          }}
          saving={busy}
        />
      }
      triggerless={fromMenu}
    >
      <PanelHead title={title} />
      <div className="grid min-h-0 flex-1 content-start gap-5 overflow-y-auto p-6 max-sm:px-4 max-sm:py-5">
        {help ? <p className="text-pretty text-brand-muted text-sm">{help}</p> : null}
        {children}
      </div>
      <div className="grid shrink-0 gap-3 border-brand-border border-t bg-white px-6 py-3 max-sm:px-4 max-sm:pb-[max(0.75rem,var(--safe-area-inset-bottom))]">
        {refused ? (
          <p className="portal-form-alert" role="alert">
            {refused}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 max-sm:*:flex-1">
          <ControlledDialogClose
            render={<Button className="portal-outline-btn" disabled={busy} type="button" />}
          >
            {save ? "Cancel" : "Close"}
          </ControlledDialogClose>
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
    </PortalPanel>
  );
}
