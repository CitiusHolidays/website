"use client";

import { type ReactNode, type RefObject, useEffect, useSyncExternalStore } from "react";
import { Dialog as BaseDialog } from "@/components/ui/foundation/base";
import { keepAboveKeyboard } from "@/lib/portal/panelKeyboard";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { loopTab, useSkipCoveredStops } from "./drawerFocus";

const BESIDE_LIST_QUERY = "(min-width: 1024px)";
const OTHER_LAYER_SELECTOR =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-record-editing]';
const TEXT_ENTRY_SELECTOR = "input, textarea, select, [contenteditable='true']";

function subscribeToWidth(onChange: () => void) {
  const query = window.matchMedia(BESIDE_LIST_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const isBesideList = () => window.matchMedia(BESIDE_LIST_QUERY).matches;
const onServer = () => true;

/** Escape belongs to whatever is open on top, and to a field someone is typing in. */
function escapeIsForTheDrawer(event: Event, drawer: HTMLElement | null) {
  const { target } = event;
  if (!(target instanceof Element) || event.defaultPrevented) {
    return !event.defaultPrevented;
  }
  const layer = target.closest(OTHER_LAYER_SELECTOR);
  if (layer && layer !== drawer) {
    return false;
  }
  return layer === drawer || !target.matches(TEXT_ENTRY_SELECTOR);
}

interface RecordDrawerProps {
  children: ReactNode;
  /** Another dialog is on top: leave Escape and outside clicks to it. */
  covered?: boolean;
  /** Where focus goes when the drawer closes. */
  finalFocus: () => HTMLElement | null;
  /** Opened by the keyboard or by an address: appears without sliding. */
  instant?: boolean;
  onRequestClose: (byKey: boolean) => void;
  open: boolean;
  popupRef: RefObject<HTMLDivElement | null>;
  titleId: string;
  /** Room for a picture or a table beside the details. */
  wide?: boolean;
}

/**
 * The frame a record opens in. From 1024px it lies over the right part of the list, which stays
 * usable. Below that it is a sheet with the page behind it inert.
 */
export function RecordDrawer({
  children,
  covered = false,
  finalFocus,
  instant = false,
  onRequestClose,
  open,
  popupRef,
  titleId,
  wide = false,
}: RecordDrawerProps) {
  const besideList = useSyncExternalStore(subscribeToWidth, isBesideList, onServer);
  // A close by the keyboard is at once too: globals.css asks data-portal-input.
  const still = open && instant;
  useSkipCoveredStops(popupRef, open && besideList && !covered);
  useEffect(() => (open ? keepAboveKeyboard() : undefined), [open]);

  return (
    <BaseDialog.Root
      disablePointerDismissal={besideList || covered}
      modal={!(besideList || covered)}
      onOpenChange={(nextOpen, details) => {
        if (nextOpen) {
          return;
        }
        details.cancel();
        const byKey = details.reason === "escape-key";
        if (covered || (byKey && !escapeIsForTheDrawer(details.event, popupRef.current))) {
          return;
        }
        onRequestClose(byKey);
      }}
      open={open}
    >
      <BaseDialog.Portal>
        {besideList ? null : (
          <BaseDialog.Backdrop
            className={`portal-record-scrim motion-reduce-spatial fixed inset-0 ${PORTAL_Z.recordDrawer} bg-[var(--portal-scrim)]`}
            data-still={still || undefined}
          />
        )}
        <BaseDialog.Popup
          aria-labelledby={titleId}
          aria-modal={besideList ? undefined : "true"}
          className={`portal-shell portal-record-drawer motion-reduce-spatial ${PORTAL_Z.recordDrawer}`}
          data-still={still || undefined}
          data-testid="portal-record-drawer"
          data-wide={wide || undefined}
          finalFocus={() => finalFocus() ?? true}
          initialFocus={popupRef}
          onKeyDown={loopTab}
          ref={popupRef}
        >
          {children}
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}
