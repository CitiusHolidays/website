import { useSyncExternalStore } from "react";
import { clearGuestDraft, readGuestDraft, writeGuestDraft } from "@/lib/sacredBharat/guestStorage";
import { createPassportStore, EMPTY_PASSPORT, type PassportSnapshot } from "./passportStore";

/** The one passport of this browser tab. On the server it stays closed and empty. */
export const passport = createPassportStore({
  forget: clearGuestDraft,
  read: readGuestDraft,
  write: writeGuestDraft,
});

const closedPassport = () => EMPTY_PASSPORT;

export function usePassport(): PassportSnapshot {
  return useSyncExternalStore(passport.subscribe, passport.snapshot, closedPassport);
}
