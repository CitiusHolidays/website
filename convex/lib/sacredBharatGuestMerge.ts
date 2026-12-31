import {
  mergePlanned,
  mergeVisits,
  type PassportVisit,
  type PlannedItem,
} from "../../src/lib/sacredBharat/passportDraft";
import type { MutationCtx } from "../_generated/server";
import { addPlanned, addVisits, type PassportOwner, type Seen } from "./sacredBharatVisits";

export interface GuestProgress {
  /** The page's own name for this change. */
  change?: string;
  seen?: Seen;
  /** The first drafts sent bare ids. */
  templeIds?: string[];
  visits?: PassportVisit[];
  wishlist?: PlannedItem[];
}

/**
 * Joins a guest's passport to an account. Unknown places and dates we cannot read are dropped
 * rather than refused, so that a draft can always be saved.
 */
export async function applyGuestProgressMerge(
  ctx: MutationCtx,
  owner: PassportOwner,
  { change, seen, templeIds = [], visits = [], wishlist = [] }: GuestProgress,
  now: number
): Promise<void> {
  const known = mergeVisits([...visits, ...templeIds.map((templeId) => ({ templeId }))], now);
  await Promise.all([
    addVisits(ctx, owner, known, now, { change, seen }),
    addPlanned(ctx, owner, mergePlanned(wishlist), now, change),
  ]);
}
