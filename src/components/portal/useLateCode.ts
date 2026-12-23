"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { fetchWhenQuiet, type LateCode } from "@/lib/portal/lateCode";

const NOT_YET = { code: undefined, status: "waiting" } as const;
const readOnServer = () => NOT_YET;

/**
 * Reads code that loads after the page, and fetches it ahead once the page's list shows. `needed` is
 * true while something on screen waits for it. Once loaded it is there on the first render, without a wait.
 */
export function useLateCode<T>(late: LateCode<T>, needed: boolean) {
  const state = useSyncExternalStore(late.subscribe, late.read, readOnServer);
  useEffect(() => {
    if (needed) {
      late.need();
    }
  }, [late, needed]);
  useEffect(() => fetchWhenQuiet(late, { withList: true }), [late]);
  return state;
}

const reloadPage = () => window.location.reload();

/** What the person can do about code that did not load, in words and as the button that does it. */
export function lateCodeHelp({ need }: Pick<LateCode<never>, "need">, outdated?: boolean) {
  return outdated
    ? {
        label: "Reload page",
        message: "Citius Connect was updated. Reload the page to go on.",
        onPress: reloadPage,
      }
    : {
        label: "Try again",
        message: "Check your connection and try again.",
        onPress: need,
      };
}

/**
 * For a window that opens on a press. `openWindow` calls `show` once its code is there, at once when
 * it was fetched ahead; if it cannot load, the person is told and can try again.
 */
export function useLateWindow<T>(
  late: LateCode<T>,
  { failure, onGiveUp, show }: { failure: string; onGiveUp?: () => void; show: () => void }
) {
  const { code } = useLateCode(late, false);
  const { confirm } = usePortalConfirm();
  const openWindow = async (): Promise<void> => {
    if (code || (await late.need())) {
      show();
      return;
    }
    const { outdated } = late.read();
    const { label, message } = lateCodeHelp(late, outdated);
    const accepted = await confirm({
      cancelLabel: "Close",
      confirmLabel: label,
      message,
      title: failure,
    });
    if (!accepted) {
      onGiveUp?.();
    } else if (outdated) {
      reloadPage();
    } else {
      await openWindow();
    }
  };
  return { code, openWindow };
}
