"use client";

import { AnimatePresence, m } from "motion/react";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { HoldToDeleteButton } from "@/components/motion-ui/hold-to-delete";
import { PortalDialogContents } from "@/components/portal/PortalDialogPresence";
import {
  ControlledAlertDialog,
  ControlledAlertDialogClose,
  ControlledAlertDialogDescription,
  ControlledAlertDialogTitle,
} from "@/components/ui/application-dialog";
import { DESTRUCTIVE_HOLD_SECONDS } from "@/lib/portal/destructiveSafetyPolicy";
import { mapMutationError } from "@/lib/portal/runMutation";
import { PORTAL_Z } from "@/lib/portal/zIndex";

/**
 * What stands between the question and its action: `details` appear under the message, and the action
 * stays off while `blocked`. It is rendered inside the dialog, so it can follow live data.
 * @typedef {(contents: (state: { blocked: boolean, details: import("react").ReactNode }) => import("react").ReactNode) => import("react").ReactNode} PortalConfirmGate
 */

/**
 * @typedef {object} PortalConfirmOptions
 * @property {string} [cancelLabel]
 * @property {string} [confirmLabel]
 * @property {boolean} [danger] Deletes something: the action must be held.
 * @property {() => HTMLElement | null} [focusWithoutOrigin] Gets the focus afterwards when the button
 *   that asked is gone. Without it, the first control of the surrounding dialog does.
 * @property {PortalConfirmGate} [gate] Something that has to be settled before the action may run.
 * @property {boolean} [losesWork] Throws away unsaved work: the action is a red outline.
 * @property {string} message
 * @property {() => unknown | Promise<unknown>} [onConfirm]
 * @property {string} title
 */

/**
 * @typedef {object} PortalConfirmApi
 * @property {boolean} active
 * @property {(options: PortalConfirmOptions) => Promise<boolean>} confirm
 */

/** @type {import("react").Context<PortalConfirmApi | null>} */
const PortalConfirmContext = createContext(null);
const ANY_DIALOG = '[role="dialog"], [role="alertdialog"]';
const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

function visibleError(error) {
  return mapMutationError(error, "Unable to complete this action. Try again.");
}

/** The page as a whole holds the focus when nothing does. Given back to it, the search box would get it. */
const isWholePage = (element) => element === document.body || element === document.documentElement;

function canReceiveRestoredFocus(element) {
  if (
    !element?.isConnected ||
    isWholePage(element) ||
    element.getAttribute("aria-disabled") === "true"
  ) {
    return false;
  }
  return !("disabled" in element && element.disabled === true);
}

/**
 * A list or heading that Tab skips can hold the focus. Named to the dialog it would pass the focus on to
 * the first link inside, so it gets it here and the dialog moves nothing.
 */
function giveFocusBack(element) {
  if (element.tabIndex >= 0 || !element.querySelector(FOCUSABLE_SELECTOR)) {
    return element;
  }
  element.focus({ preventScroll: true });
  return false;
}

/** An option leaves with its list, so focus returns to the control that opened the list. */
function lastingOrigin(element) {
  const list = element?.closest('[role="listbox"]');
  if (!list?.id) {
    return element;
  }
  const opener = Array.from(document.querySelectorAll("[aria-controls]")).find(
    (candidate) => candidate.getAttribute("aria-controls") === list.id
  );
  return opener ?? element;
}

/** The panel or window the question is about: the one around the focus, or else the one in front. */
const surroundingDialog = (element) =>
  element?.closest(ANY_DIALOG) ?? [...document.querySelectorAll('[role="dialog"]')].at(-1) ?? null;

/** @type {PortalConfirmGate} */
const openGate = (contents) => contents({ blocked: false, details: null });

/** The safe choice on the left, focused first; the action at the far end, whatever it does. */
function ConfirmActions({ blocked, cancelRef, onConfirm, state, staysInView }) {
  const { cancelLabel, confirmLabel, danger, error, losesWork, pending } = state;
  const idleLabel = danger ? `Hold to ${confirmLabel.toLowerCase()}` : confirmLabel;
  const label = pending ? `${confirmLabel}…` : idleLabel;
  return (
    <div
      className={`portal-confirm-actions flex flex-wrap justify-between gap-2 border-brand-border border-t px-6 py-3 max-sm:px-4 max-sm:*:flex-1 ${staysInView ? "sticky bottom-0 bg-white" : ""}`}
    >
      <ControlledAlertDialogClose
        className="portal-outline-btn"
        data-testid="portal-confirm-cancel"
        disabled={pending}
        ref={cancelRef}
        type="button"
      >
        {cancelLabel}
      </ControlledAlertDialogClose>
      {danger ? (
        <HoldToDeleteButton
          className="portal-hold-btn"
          data-testid="portal-confirm-hold"
          disabled={pending || blocked}
          holdSeconds={DESTRUCTIVE_HOLD_SECONDS}
          key={error ? `retry-${error}` : "hold"}
          onConfirm={onConfirm}
        >
          {label}
        </HoldToDeleteButton>
      ) : (
        <button
          className={losesWork ? "portal-danger-btn" : "portal-primary-btn"}
          data-testid="portal-confirm-submit"
          disabled={pending || blocked}
          onClick={onConfirm}
          type="button"
        >
          {label}
        </button>
      )}
    </div>
  );
}

export function PortalConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const resolverRef = useRef(null);
  const originRef = useRef(null);
  const fallbackRootRef = useRef(null);
  const focusWithoutOriginRef = useRef(null);
  const cancelRef = useRef(null);
  const actionInFlightRef = useRef(false);
  const stateRef = useRef(null);
  const errorId = `${useId().replaceAll(":", "")}-confirm-error`;
  const isOpen = Boolean(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // A panel can close under its question, when its save is answered late. Whatever it then gives the
  // focus to keeps it after the question.
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const follow = ({ target }) => {
      if (
        target instanceof HTMLElement &&
        !target.closest(`${ANY_DIALOG}, [data-base-ui-focus-guard]`) &&
        canReceiveRestoredFocus(target)
      ) {
        originRef.current = target;
      }
    };
    document.addEventListener("focusin", follow);
    return () => document.removeEventListener("focusin", follow);
  }, [isOpen]);

  const finish = (result) => {
    if (actionInFlightRef.current) {
      return;
    }
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setState(null);
    resolve?.(result);
  };

  const confirm = useCallback(
    ({
      cancelLabel = "Cancel",
      confirmLabel = "Confirm",
      danger = false,
      focusWithoutOrigin,
      gate = openGate,
      losesWork = false,
      message,
      onConfirm,
      title,
    }) =>
      new Promise((resolve) => {
        resolverRef.current?.(false);
        resolverRef.current = resolve;
        originRef.current = lastingOrigin(
          document.activeElement instanceof HTMLElement ? document.activeElement : null
        );
        fallbackRootRef.current = surroundingDialog(originRef.current);
        focusWithoutOriginRef.current = focusWithoutOrigin;
        actionInFlightRef.current = false;
        setState({
          cancelLabel,
          confirmLabel,
          danger,
          error: "",
          gate,
          losesWork,
          message,
          onConfirm,
          pending: false,
          title,
        });
      }),
    []
  );
  const api = useMemo(() => ({ active: isOpen, confirm }), [confirm, isOpen]);

  const runConfirmAction = async () => {
    const { current } = stateRef;
    if (!(current && !actionInFlightRef.current)) {
      return;
    }
    if (!current.onConfirm) {
      finish(true);
      return;
    }
    actionInFlightRef.current = true;
    setState((previous) => (previous ? { ...previous, error: "", pending: true } : previous));
    try {
      await current.onConfirm();
      actionInFlightRef.current = false;
      finish(true);
    } catch (error) {
      actionInFlightRef.current = false;
      const words = visibleError(error);
      setState((previous) => (previous ? { ...previous, error: words, pending: false } : previous));
      queueMicrotask(() => cancelRef.current?.focus());
    }
  };

  const handleOpenChange = (nextOpen) => {
    if (!nextOpen) {
      finish(false);
    }
  };
  const handleConfirm = () => {
    runConfirmAction();
  };
  const retainFocusOnBackdropPointerDown = (event) => {
    event.preventDefault();
  };
  const resolveFinalFocus = () => {
    if (canReceiveRestoredFocus(originRef.current)) {
      return giveFocusBack(originRef.current);
    }
    const chosen = focusWithoutOriginRef.current?.();
    if (canReceiveRestoredFocus(chosen)) {
      return giveFocusBack(chosen);
    }
    const fallback = Array.from(
      fallbackRootRef.current?.querySelectorAll(FOCUSABLE_SELECTOR) ?? []
    ).find(canReceiveRestoredFocus);
    return fallback ?? (fallbackRootRef.current?.isConnected ? fallbackRootRef.current : false);
  };
  useEffect(
    () => () => {
      resolverRef.current?.(false);
      resolverRef.current = null;
      actionInFlightRef.current = false;
    },
    []
  );

  return (
    <PortalConfirmContext.Provider value={api}>
      <div className="contents">{children}</div>
      <ControlledAlertDialog
        backdropClassName="portal-confirm-backdrop portal-dialog-scrim motion-reduce-spatial absolute inset-0 bg-[var(--portal-scrim)]"
        backdropRender={<div onPointerDown={retainFocusOnBackdropPointerDown} />}
        closeDisabled={Boolean(state?.pending)}
        initialFocus={cancelRef}
        onOpenChange={handleOpenChange}
        open={isOpen}
        popupClassName="portal-shell portal-dialog motion-reduce-spatial relative max-h-[calc(100dvh-2rem)] w-full max-w-md overflow-y-auto rounded-xl border border-brand-border bg-white shadow-portal"
        popupFinalFocus={resolveFinalFocus}
        popupRender={<div data-testid="portal-confirm-dialog" />}
        triggerless
        viewportClassName={`fixed inset-0 ${PORTAL_Z.confirm} grid place-items-center p-4`}
      >
        <PortalDialogContents open={isOpen}>
          {state?.gate(({ blocked, details }) => (
            <>
              <div className="px-6 pt-5 pb-6 max-sm:px-4">
                <ControlledAlertDialogTitle className="text-pretty font-heading font-semibold text-[length:var(--portal-page-title-size)] text-brand-dark leading-tight tracking-tight">
                  {state.title}
                </ControlledAlertDialogTitle>
                <ControlledAlertDialogDescription className="mt-2 whitespace-pre-line text-pretty text-brand-muted text-sm leading-relaxed">
                  {state.message}
                </ControlledAlertDialogDescription>
                {details}
                <AnimatePresence>
                  {state.error ? (
                    <m.p
                      animate={{ opacity: 1 }}
                      className="portal-form-alert mt-4"
                      exit={{ opacity: 0 }}
                      id={errorId}
                      initial={{ opacity: 0 }}
                      key="portal-confirm-error"
                      role="alert"
                    >
                      {state.error}
                    </m.p>
                  ) : null}
                </AnimatePresence>
              </div>
              <ConfirmActions
                blocked={blocked}
                cancelRef={cancelRef}
                onConfirm={handleConfirm}
                state={state}
                staysInView={Boolean(details)}
              />
            </>
          ))}
        </PortalDialogContents>
      </ControlledAlertDialog>
    </PortalConfirmContext.Provider>
  );
}

export function usePortalConfirm() {
  const ctx = use(PortalConfirmContext);
  if (!ctx) {
    throw new Error("usePortalConfirm must be used within PortalConfirmProvider");
  }
  return ctx;
}

export function usePortalConfirmActive() {
  return use(PortalConfirmContext)?.active ?? false;
}
