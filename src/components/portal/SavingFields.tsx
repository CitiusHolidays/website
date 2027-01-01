"use client";

import { type ReactNode, use, useLayoutEffect, useRef } from "react";
import { SavingContext } from "@/components/ui/savingContext";

/**
 * Fields that wait while their form saves, so that nobody types what that save does not take. The
 * words in them stay. A field that is switched off loses the focus, so the one that had it gets it
 * back when the form is still there afterwards.
 */
export function SavingFields({
  children,
  className = "contents",
  saving,
}: {
  children: ReactNode;
  /** The fields' own layout, where they need a box. Otherwise the group adds none. */
  className?: string;
  saving: boolean;
}) {
  const fieldsRef = useRef<HTMLFieldSetElement>(null);
  const focusedRef = useRef<Element | null>(null);
  // A part of a form that is held already stays so.
  const held = use(SavingContext) || saving;
  useLayoutEffect(() => {
    const fields = fieldsRef.current;
    const { activeElement } = document;
    if (held) {
      focusedRef.current = fields?.contains(activeElement) ? activeElement : null;
      return;
    }
    const focused = focusedRef.current;
    focusedRef.current = null;
    // Whoever moved the focus on purpose meanwhile, to the reason or another part, keeps it there.
    const isLost = activeElement === focused || !activeElement || activeElement.contains(fields);
    if (focused instanceof HTMLElement && focused.isConnected && isLost) {
      focused.focus({ preventScroll: true });
    }
  }, [held]);
  return (
    <SavingContext value={held}>
      <fieldset className={className} disabled={held} ref={fieldsRef} role="presentation">
        {children}
      </fieldset>
    </SavingContext>
  );
}
