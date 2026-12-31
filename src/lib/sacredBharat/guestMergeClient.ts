import { mergePlanned, mergeVisits, type PassportDraft } from "./passportDraft";

const hasProgress = (draft: PassportDraft) => draft.visits.length > 0 || draft.wishlist.length > 0;

export function shouldStartGuestMerge({
  draft,
  guestHydrated,
  isAuthenticated,
  mergeStarted,
}: {
  draft: PassportDraft;
  guestHydrated: boolean;
  isAuthenticated: boolean;
  mergeStarted: boolean;
}) {
  return isAuthenticated && guestHydrated && !mergeStarted && hasProgress(draft);
}

/** What to show while a guest's draft and the account are both on screen. */
export function combineGuestAndServerProgress(...passports: PassportDraft[]): PassportDraft {
  return {
    visits: mergeVisits(
      passports.flatMap(({ visits }) => visits),
      Date.now()
    ),
    wishlist: mergePlanned(passports.flatMap(({ wishlist }) => wishlist)),
  };
}

/** Sends the draft once and forgets it only when the account has it. Safe to repeat. */
export async function mergeGuestProgressDraft<Progress>({
  clearDraft,
  draft,
  merge,
}: {
  clearDraft: (saved: PassportDraft) => void;
  draft: PassportDraft;
  merge: (draft: PassportDraft) => Promise<Progress>;
}) {
  if (!hasProgress(draft)) {
    return { progress: null, status: "empty" as const };
  }
  try {
    const progress = await merge(draft);
    clearDraft(draft);
    return { progress, status: "success" as const };
  } catch {
    return { progress: null, status: "error" as const };
  }
}
