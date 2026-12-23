"use client";

import { createContext, use } from "react";

interface DialogPresence {
  /** Tells `PortalDialogOpenings` that the window has left the page. */
  gone: () => void;
  /** True from the close until the window has left the page. */
  leaving: boolean;
}

const STAYING: DialogPresence = { gone: () => undefined, leaving: false };
export const DialogPresenceContext = createContext(STAYING);

/** For the window of one opening: whether it is on its way out. */
export function useDialogPresence() {
  return use(DialogPresenceContext);
}
