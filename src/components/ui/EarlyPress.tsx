"use client";

import { useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";

const neverChanges = () => () => undefined;

/**
 * What a button says that was pressed before its page was ready. The server draws it hidden, the script
 * of `HOLD_UNANSWERED_FORMS` shows it, and it is gone once React has started. It hangs under its button,
 * outside the flow, so nothing on the page moves: the element around both has to be `relative`.
 */
export function EarlyPress({ className }: { className?: string }) {
  const isReady = useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );
  return isReady ? null : (
    <span
      className={cn(
        "pointer-events-none absolute inset-x-0 top-full z-10 block text-center text-sm leading-5",
        className
      )}
      role="status"
    >
      <span data-early-press="" hidden suppressHydrationWarning>
        Still loading. Press again in a moment.
      </span>
    </span>
  );
}
