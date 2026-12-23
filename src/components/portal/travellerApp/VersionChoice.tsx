"use client";

import type { ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import type { RecordAction } from "@/components/portal/record/RecordDocument";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import type { SaveState } from "./SaveText";

/**
 * What the head says and offers while two people's versions wait for a choice: nothing is saved, and
 * its button leads to the notice with both. `showNotice` brings the side of the page that has it.
 */
export function useVersionChoice(noticeRef: RefObject<HTMLElement | null>, showNotice: () => void) {
  return {
    main: {
      id: "choose-version",
      label: "Choose a version",
      onSelect: () => {
        flushSync(showNotice);
        const notice = noticeRef.current;
        notice?.scrollIntoView({ block: "nearest" });
        notice?.focus({ preventScroll: true });
      },
    },
    save: { kind: "choice" },
  } satisfies { main: RecordAction; save: SaveState };
}

/** A phone's head scrolls away. While a version has to be chosen it stays, as it does on a wide screen. */
export function ChoiceHead({ children, choosing }: { children: ReactNode; choosing: boolean }) {
  return (
    <div
      className={
        choosing
          ? `max-lg:sticky max-lg:top-(--portal-chrome-height) ${PORTAL_Z.toolbar} lg:contents`
          : "contents"
      }
    >
      {children}
    </div>
  );
}
