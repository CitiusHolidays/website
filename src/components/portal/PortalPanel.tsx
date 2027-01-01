"use client";

import { ArrowLeft, X } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type Ref,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useSyncExternalStore,
} from "react";
import { usePortalConfirmActive } from "@/components/portal/PortalConfirmDialog";
import { Button } from "@/components/ui/application-button";
import {
  ControlledDialog,
  type ControlledDialogProps,
  ControlledDialogTitle,
} from "@/components/ui/application-dialog";
import { openLayer, stayInPanel } from "@/lib/portal/pageLeave";
import { keepAboveKeyboard } from "@/lib/portal/panelKeyboard";
import { shownRecordNoun, showPanel, subscribePanelLayers } from "@/lib/portal/panelLayers";
import { formDeepLink } from "@/lib/portal/recordLink";
import { PORTAL_Z } from "@/lib/portal/zIndex";

const noRecordOnServer = () => "";

const PanelContext = createContext({
  back: "",
  busy: false,
  goBack: (): void => undefined,
  requestClose: (): void => undefined,
});

/** The panel's first line, the same everywhere: the way back, the name and the close button. */
export function PanelHead({
  closeLabel = "Close dialog",
  closeRef,
  onClose,
  title,
  titleRef,
}: {
  closeLabel?: string;
  closeRef?: Ref<HTMLButtonElement>;
  /** For a panel that may be closed while its work goes on. */
  onClose?: () => void;
  title: ReactNode;
  /** The title takes the focus when the panel opens. */
  titleRef?: Ref<HTMLHeadingElement>;
}) {
  const { back, busy, goBack, requestClose } = use(PanelContext);
  return (
    <header className="flex min-h-14 shrink-0 items-center gap-2 border-brand-border border-b bg-white py-1.5 pr-3 pl-6 max-sm:pl-4">
      {back ? (
        <Button
          aria-label={back}
          className="portal-record-icon-btn -ml-2"
          disabled={busy}
          onClick={goBack}
          title={back}
          type="button"
        >
          <ArrowLeft aria-hidden="true" size={20} />
        </Button>
      ) : null}
      <ControlledDialogTitle
        className="wrap-anywhere min-w-0 flex-1 text-pretty font-semibold text-base text-brand-dark leading-snug outline-none"
        ref={titleRef}
        tabIndex={titleRef ? -1 : undefined}
      >
        {title}
      </ControlledDialogTitle>
      <Button
        aria-label={closeLabel}
        className="portal-record-icon-btn"
        disabled={busy && !onClose}
        onClick={onClose ?? requestClose}
        ref={closeRef}
        type="button"
      >
        <X aria-hidden="true" size={20} />
      </Button>
    </header>
  );
}

export interface PortalPanelProps {
  /** Return false to keep the panel open, for example while asking about unsaved work. */
  allowClose?: () => boolean;
  /** What the way back is called where the panel lies over another panel and not over a record. */
  backLabel?: string;
  /** A save is running: nothing closes the panel. */
  busy?: boolean;
  children: ReactNode;
  finalFocus?: ControlledDialogProps["popupFinalFocus"];
  initialFocus?: ControlledDialogProps["initialFocus"];
  /** Where the way back leads when that is not the same as closing. */
  onBack?: () => void;
  onClose: () => void;
  open: boolean;
  popupRef?: Ref<HTMLDivElement>;
  popupRender?: ControlledDialogProps["popupRender"];
  /** False opens it in the same moment. True also finds the button behind a menu that opened it. */
  triggerless?: boolean;
  /** Room for a picture or a table. */
  wide?: boolean;
}

/**
 * The side panel for everything that is not a record itself: forms, imports, exports, checks and the
 * last look before something is sent. It lies exactly where a record lies, so one opened from a record
 * takes the panel over and shows the way back. The record stays as it was underneath. On a phone it is
 * a full-height sheet.
 *
 * Escape, a click outside and the browser's Back all close it through `allowClose`. Only a form that a
 * link opened together with its page goes with that page on Back. Use
 * `usePortalConfirm` for a yes or no question; that is the only centred box.
 */
export function PortalPanel({
  allowClose,
  backLabel,
  busy = false,
  children,
  finalFocus,
  initialFocus,
  onBack,
  onClose,
  open,
  popupRef,
  popupRender,
  triggerless = true,
  wide = false,
}: PortalPanelProps) {
  const confirmActive = usePortalConfirmActive();
  const noun = useSyncExternalStore(subscribePanelLayers, shownRecordNoun, noRecordOnServer);
  const back = backLabel ?? (noun ? `Back to ${noun}` : "");
  const closeDisabled = open && (busy || confirmActive);
  const requestClose = () => {
    if (closeDisabled) {
      stayInPanel();
    } else if (allowClose?.() ?? true) {
      onClose();
    }
  };
  const goBack = busy ? requestClose : (onBack ?? requestClose);
  const layerRef = useRef<ReturnType<typeof openLayer> | null>(null);
  // Escape and a press outside belong to what lies in front, such as a file preview.
  const allowDismiss = () =>
    layerRef.current?.isFront() === false ? false : (allowClose?.() ?? true);
  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      onClose();
    }
  };
  const stepBack = useEffectEvent(goBack);
  const leave = useEffectEvent(requestClose);
  useEffect(() => {
    if (!open) {
      return;
    }
    const hidePanel = showPanel();
    const stopFollowingKeyboard = keepAboveKeyboard();
    // A form that a link opened came with its page, so Back goes to where the link was.
    const cameWithPage = formDeepLink(new URLSearchParams(window.location.search).get("open"));
    const layer = openLayer({
      back: cameWithPage ? null : () => stepBack(),
      leave: () => leave(),
    });
    layerRef.current = layer;
    return () => {
      layerRef.current = null;
      layer.remove();
      stopFollowingKeyboard();
      hidePanel();
    };
  }, [open]);

  return (
    <ControlledDialog
      allowClose={allowDismiss}
      backdropClassName="portal-record-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
      backdropForced={!backLabel}
      closeDisabled={closeDisabled}
      initialFocus={initialFocus}
      modal={!confirmActive}
      onOpenChange={handleOpenChange}
      open={open}
      popupClassName={`portal-shell portal-record-drawer ${wide ? "portal-drawer-wide" : "portal-drawer-form"} motion-reduce-spatial pointer-events-auto overscroll-contain`}
      popupFinalFocus={finalFocus}
      popupRef={popupRef}
      popupRender={popupRender}
      triggerless={triggerless}
      viewportClassName={`fixed inset-0 ${PORTAL_Z.entityModal}`}
    >
      <PanelContext value={{ back, busy, goBack, requestClose }}>{children}</PanelContext>
    </ControlledDialog>
  );
}
