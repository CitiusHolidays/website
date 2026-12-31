import { useSyncExternalStore } from "react";
import { clearGuestDraft, readGuestDraft, writeGuestDraft } from "@/lib/sacredBharat/guestStorage";
import { createPassportStore, EMPTY_PASSPORT, type PassportSnapshot } from "./passportStore";
import { readWaiting, writeWaiting } from "./waitingStorage";

/** The one passport of this browser tab. On the server it stays closed and empty. */
export const passport = createPassportStore({
  forget: clearGuestDraft,
  read: readGuestDraft,
  readWaiting,
  write: writeGuestDraft,
  writeWaiting,
});

const closedPassport = () => EMPTY_PASSPORT;

export function usePassport(): PassportSnapshot {
  return useSyncExternalStore(passport.subscribe, passport.snapshot, closedPassport);
}
