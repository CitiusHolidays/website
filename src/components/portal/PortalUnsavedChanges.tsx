"use client";

import {
  createContext,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
} from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { guardPageLeave, stayInPanel } from "@/lib/portal/pageLeave";

type ReportUnsavedChanges = (source: string, unsaved: boolean) => void;

const UnsavedChangesContext = createContext<ReportUnsavedChanges | null>(null);

/** Tells the surrounding dialog frame that this form holds work that closing would lose. */
export function useReportUnsavedChanges(unsaved: boolean) {
  const source = useId();
  const report = use(UnsavedChangesContext);
  useEffect(() => {
    report?.(source, unsaved);
    return () => report?.(source, false);
  }, [report, source, unsaved]);
}

export function UnsavedChangesProvider({
  children,
  report,
}: {
  children: ReactNode;
  report: ReportUnsavedChanges;
}) {
  return <UnsavedChangesContext value={report}>{children}</UnsavedChangesContext>;
}

const LeaveScopeContext = createContext<((to: URL) => boolean) | null>(null);

/**
 * For a part of a page that has its own address: every form inside asks when `leaves` says that an
 * address takes the part away, not only when the whole page goes.
 */
export function LeaveScope({
  children,
  leaves,
}: {
  children: ReactNode;
  leaves: (to: URL) => boolean;
}) {
  return <LeaveScopeContext value={leaves}>{children}</LeaveScopeContext>;
}

/**
 * Asks before unsaved work is lost: when its dialog closes, and when the page is left by a link, Back,
 * the command window or a reload. `allowClose` answers a dialog's close request; `requestClose` is
 * for buttons that close directly, and `leaveForm` for a button that leads from the form to another
 * part of the same dialog. A saved form closes without any of them.
 */
export function useUnsavedChangesGuard({
  busy,
  close,
  discard = close,
  leaves: formLeaves,
  open = true,
  popupRef,
  question,
  unsaved = false,
}: {
  /** True while a save runs: nothing closes and nothing is asked. */
  busy?: () => boolean;
  close: () => void;
  /**
   * Drops what was typed when the person agrees to leave the page, which may be kept and shown again.
   * Needed where `close` does more than close this form, such as moving to another address.
   */
  discard?: () => void;
  /** Whether an address takes this form away. Unless given, the LeaveScope around it says, or every other page does. */
  leaves?: (to: URL) => boolean;
  /** False while the dialog closes: what it still shows is already saved or dropped. */
  open?: boolean;
  /** Lets an outside click return focus to the field the person was in. */
  popupRef?: RefObject<HTMLElement | null>;
  /** The whole question, for work that is not a form's changes. Its message stands alone. */
  question?: Record<"cancelLabel" | "confirmLabel" | "message" | "title", string>;
  unsaved?: boolean;
}) {
  const { active, confirm } = usePortalConfirm();
  const scopeLeaves = use(LeaveScopeContext);
  const leaves = formLeaves ?? scopeLeaves;
  const [sources] = useState(() => new Set<string>());
  const [report] = useState(() => (source: string, isUnsaved: boolean) => {
    if (isUnsaved) {
      sources.add(source);
    } else {
      sources.delete(source);
    }
  });

  const lastFocusedRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const rememberFocus = ({ target }: FocusEvent) => {
      if (target instanceof HTMLElement && popupRef?.current?.contains(target)) {
        lastFocusedRef.current = target;
      }
    };
    document.addEventListener("focusin", rememberFocus);
    return () => document.removeEventListener("focusin", rememberFocus);
  }, [popupRef]);

  const ask = (move: () => void, loss: string) => {
    if (!popupRef?.current?.contains(document.activeElement)) {
      lastFocusedRef.current?.focus({ preventScroll: true });
    }
    confirm({
      cancelLabel: "Keep editing",
      confirmLabel: "Discard changes",
      losesWork: true,
      message: `This form has changes that are not saved. ${loss}`,
      title: "Discard changes?",
      ...question,
    }).then((agreed) => {
      if (agreed) {
        move();
      } else {
        stayInPanel();
      }
    });
  };
  /** Whether `move` may run now. When something would be lost it asks, and a yes runs `move`. */
  const mayLeave = (move: () => void) => {
    if (!open) {
      return true;
    }
    if (active || busy?.()) {
      stayInPanel();
      return false;
    }
    if (!unsaved && sources.size === 0) {
      return true;
    }
    ask(move, "Closing it will lose them.");
    return false;
  };
  const allowClose = () => mayLeave(close);
  const leaveForm = (move: () => void) => {
    if (mayLeave(move)) {
      move();
    }
  };

  const pagePathRef = useRef("");
  const checkLeave = useEffectEvent((to: URL | null) => {
    const saving = busy?.() ?? false;
    if (!(open && (unsaved || saving || sources.size > 0))) {
      return "go";
    }
    if (to && !(leaves ? leaves(to) : to.pathname !== pagePathRef.current)) {
      return "go";
    }
    return active || saving ? "wait" : "ask";
  });
  const askToLeave = useEffectEvent((move: () => void) =>
    ask(move, "Leaving this page will lose them.")
  );
  const discardWork = useEffectEvent(() => discard());
  useEffect(() => {
    pagePathRef.current = window.location.pathname;
    return guardPageLeave({
      ask: (move) => askToLeave(move),
      check: (to) => checkLeave(to),
      discard: () => discardWork(),
    });
  }, []);
  const requestClose = () => leaveForm(close);

  return { allowClose, leaveForm, report, requestClose };
}
