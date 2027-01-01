"use client";

import { createContext, use, useEffect, useRef, useState } from "react";
import { toast as sonnerToast, Toaster, useSonner } from "@/components/ui/foundation/toast";
import { PORTAL_Z, PORTAL_Z_INDEX } from "@/lib/portal/zIndex";

/**
 * @typedef {object} PortalToastApi
 * @property {(message: string) => string} error
 * @property {(message: string) => string} info
 * @property {(message: string, action?: { label: string, onAction: () => void }) => string} success
 */

/** @type {import("react").Context<PortalToastApi | null>} */
const PortalToastContext = createContext(null);

const TOASTER_ID = "portal";
const MAX_VISIBLE_TOASTS = 5;
const PORTAL_TOAST_DURATION = {
  error: Number.POSITIVE_INFINITY,
  info: 5000,
  success: 5000,
};
const SONNER_TOAST_BY_TONE = {
  error: sonnerToast.error,
  info: sonnerToast.info,
  success: sonnerToast.success,
};
const PORTAL_TOAST_ICONS = {
  error: null,
  info: null,
  success: null,
};
const TOAST_GAP = 8;
/** How far up the toasts stand to clear a bar with buttons; `standClear` sets it. */
const TOAST_CLEARANCE = "--portal-toast-clearance";
/** Clears the phone's bottom bar; from 1024px there is none and its height is 0. */
const PORTAL_TOAST_BOTTOM = `max(1rem, var(--safe-area-inset-bottom), calc(var(--portal-bottom-bar-height, 0px) + 0.5rem), var(${TOAST_CLEARANCE}, 0px))`;
const PORTAL_TOAST_OFFSET = {
  bottom: PORTAL_TOAST_BOTTOM,
  right: "max(1rem, var(--safe-area-inset-right))",
};
const PORTAL_TOAST_MOBILE_OFFSET = {
  bottom: PORTAL_TOAST_BOTTOM,
  left: "max(1rem, var(--safe-area-inset-left))",
  right: "max(1rem, var(--safe-area-inset-right))",
};
const PORTAL_TOASTER_STYLE = {
  "--width": "min(22rem, calc(100vw - 2rem))",
  zIndex: PORTAL_Z_INDEX.toast,
};
const PORTAL_TOAST_OPTIONS = {
  classNames: {
    content: "portal-sonner-content",
    title: "portal-sonner-title",
    toast: "portal-sonner-toast",
  },
  unstyled: true,
};

const OPEN_WINDOW = ":is(.portal-dialog, .portal-record-drawer)[data-open]";
const PAGE_BAR = ".portal-content-panel :is(.sticky[class*='bottom-'], [data-foot-bar])";

/** The bars that can be at the foot of the screen: each open window's last row of buttons, else the page's. */
function barsAtTheFoot() {
  const dialogs = [...document.querySelectorAll(OPEN_WINDOW)];
  return dialogs.length > 0
    ? dialogs.flatMap((dialog) =>
        [...dialog.querySelectorAll(":is(.border-t, [data-foot-bar]):has(button)")].slice(-1)
      )
    : [...document.querySelectorAll(PAGE_BAR)];
}

/** Puts the toasts above a bar they would cover from their usual place, and back when it has gone. */
function standClear() {
  const toaster = document.querySelector(".portal-toast-safe-area");
  if (!toaster) {
    return;
  }
  toaster.style.removeProperty(TOAST_CLEARANCE);
  const { bottom, left, right } = toaster.getBoundingClientRect();
  const toasts = [...toaster.children];
  const tallest = Math.max(0, ...toasts.map((toast) => toast.offsetHeight));
  const top = bottom - tallest - TOAST_GAP * toasts.length;
  const covered = barsAtTheFoot()
    .map((bar) => bar.getBoundingClientRect())
    .filter(
      (bar) =>
        bar.height > 0 &&
        bar.left < right &&
        bar.right > left &&
        bar.top < bottom &&
        bar.bottom > top
    );
  if (covered.length > 0) {
    const clearance = window.innerHeight - Math.min(...covered.map((bar) => bar.top)) + TOAST_GAP;
    toaster.style.setProperty(TOAST_CLEARANCE, `${clearance}px`);
  }
}

/** Watches the page only while a toast is on it. */
function ToastClearance() {
  const { toasts } = useSonner();
  const showing = toasts.some((toast) => toast.toasterId === TOASTER_ID);

  useEffect(() => {
    if (!showing) {
      return;
    }
    standClear();
    const observer = new window.MutationObserver(standClear);
    observer.observe(document.body, { childList: true, subtree: true });
    const events = ["resize", "scroll", "transitionend"];
    for (const event of events) {
      window.addEventListener(event, standClear, { capture: true, passive: true });
    }
    return () => {
      observer.disconnect();
      for (const event of events) {
        window.removeEventListener(event, standClear, true);
      }
    };
  }, [showing]);

  return null;
}

function createToastId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function ToastDismissButton({ onDismissToast, toastId }) {
  const handleDismiss = () => onDismissToast(toastId);

  return (
    <button
      aria-label="Dismiss notification"
      className="portal-sonner-dismiss"
      onClick={handleDismiss}
      type="button"
    >
      Dismiss
    </button>
  );
}

function retireToast(id, activeToastIdsRef, pendingToastsRef) {
  if (!activeToastIdsRef.current.includes(id)) {
    return;
  }
  activeToastIdsRef.current = activeToastIdsRef.current.filter((activeId) => activeId !== id);
  queueMicrotask(() => {
    const nextToast = pendingToastsRef.current.shift();
    if (nextToast) {
      showToast(nextToast, activeToastIdsRef, pendingToastsRef);
    }
  });
}

function dismissToast(id, activeToastIdsRef, pendingToastsRef) {
  retireToast(id, activeToastIdsRef, pendingToastsRef);
  sonnerToast.dismiss(id);
}

/** One press that belongs to what the notice says, such as Undo. The notice leaves with it. */
function ToastAction({ action, onDismissToast, toastId }) {
  const handleAction = () => {
    onDismissToast(toastId);
    action.onAction();
  };
  return (
    <button className="portal-sonner-dismiss" onClick={handleAction} type="button">
      {action.label}
    </button>
  );
}

function showToast({ action, id, message, tone }, activeToastIdsRef, pendingToastsRef) {
  activeToastIdsRef.current.push(id);
  const handleRemoval = () => retireToast(id, activeToastIdsRef, pendingToastsRef);
  const dismiss = (toastId) => dismissToast(toastId, activeToastIdsRef, pendingToastsRef);
  SONNER_TOAST_BY_TONE[tone](<span>{message}</span>, {
    action: (
      <span className="flex shrink-0 gap-1">
        {action ? <ToastAction action={action} onDismissToast={dismiss} toastId={id} /> : null}
        <ToastDismissButton onDismissToast={dismiss} toastId={id} />
      </span>
    ),
    duration: PORTAL_TOAST_DURATION[tone],
    id,
    onAutoClose: handleRemoval,
    onDismiss: handleRemoval,
    toasterId: TOASTER_ID,
  });
  return id;
}

export function PortalToastProvider({ children }) {
  const activeToastIdsRef = useRef([]);
  const pendingToastsRef = useRef([]);
  const [api] = useState(() => {
    const enqueueToast = (message, tone, action) => {
      const toastEntry = { action, id: createToastId(), message, tone };
      if (activeToastIdsRef.current.length >= MAX_VISIBLE_TOASTS) {
        pendingToastsRef.current.push(toastEntry);
        return toastEntry.id;
      }
      return showToast(toastEntry, activeToastIdsRef, pendingToastsRef);
    };
    return {
      error: (message) => enqueueToast(message, "error"),
      info: (message) => enqueueToast(message, "info"),
      success: (message, action) => enqueueToast(message, "success", action),
    };
  });

  useEffect(
    () => () => {
      for (const id of activeToastIdsRef.current) {
        sonnerToast.dismiss(id);
      }
      activeToastIdsRef.current = [];
      pendingToastsRef.current = [];
    },
    []
  );

  return (
    <PortalToastContext.Provider value={api}>
      {children}
      <ToastClearance />
      <Toaster
        className={`portal-toast-safe-area ${PORTAL_Z.toast}`}
        containerAriaLabel="Portal notifications"
        expand={false}
        gap={TOAST_GAP}
        icons={PORTAL_TOAST_ICONS}
        id={TOASTER_ID}
        mobileOffset={PORTAL_TOAST_MOBILE_OFFSET}
        offset={PORTAL_TOAST_OFFSET}
        position="bottom-right"
        style={PORTAL_TOASTER_STYLE}
        toastOptions={PORTAL_TOAST_OPTIONS}
        visibleToasts={MAX_VISIBLE_TOASTS}
      />
    </PortalToastContext.Provider>
  );
}

export function usePortalToast() {
  const ctx = use(PortalToastContext);
  if (!ctx) {
    throw new Error("usePortalToast must be used within PortalToastProvider");
  }
  return ctx;
}
