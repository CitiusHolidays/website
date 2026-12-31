import { type Infer, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { mapWithConcurrency } from "./importWorkerPolicy";
import type { PortalAccess } from "./lib";
import { sharedNameKeys } from "./lib/travellerNames";
import { passportDetailsOf, payloadNumberHash } from "./passportDetailsWrite";
import {
  requireWritableJob,
  type TravellerGroupScope,
  travellerInGroupScope,
} from "./tourManagerGroupScope";

/**
 * The guests of a Job Card as an import compares its rows with them. Each guest takes a read of their
 * own for the passport, and Convex allows about 4,000 reads in one function. So the import's action
 * asks for them page by page and hands the pages to the preview: the size of a Job Card decides
 * nothing. A page holds what tells guests apart, with passport numbers as hashes only.
 */
export const importGuestValidator = v.object({
  _id: v.id("travellers"),
  contactNo: v.optional(v.string()),
  fullName: v.string(),
  givenName: v.optional(v.string()),
  importKey: v.optional(v.string()),
  passport: v.optional(
    v.object({
      lastFour: v.optional(v.string()),
      /** The hash of the number inside the saved details, once somebody had to look; null for none. */
      openedHash: v.optional(v.union(v.string(), v.null())),
      passportNumberHash: v.optional(v.string()),
    })
  ),
  surname: v.optional(v.string()),
});
export type ImportGuest = Infer<typeof importGuestValidator>;

export const importGuestPageValidator = v.object({
  cursor: v.union(v.string(), v.null()),
  guests: v.array(importGuestValidator),
});

const GUESTS_ON_A_PAGE = 400;
const READS_AT_ONCE = 100;
/** Saved details one preview opens by itself. For more it names the guests, and the action asks. */
const OPENED_BY_A_PREVIEW = 1000;

async function importGuestOf(ctx: QueryCtx, guest: Doc<"travellers">): Promise<ImportGuest> {
  const { _id, contactNo, fullName, givenName, importKey, surname } = guest;
  const saved = await passportDetailsOf(ctx, _id);
  const passport = saved
    ? { lastFour: saved.lastFour, passportNumberHash: saved.passportNumberHash }
    : undefined;
  return { _id, contactNo, fullName, givenName, importKey, passport, surname };
}

/** One page of the guests the importer may see, so that a preview names nobody else. */
export async function listImportGuestsHandler(
  ctx: QueryCtx,
  args: { access: PortalAccess; cursor: string | null; jobCardId: Id<"jobCards"> }
): Promise<Infer<typeof importGuestPageValidator>> {
  const { scope } = await requireWritableJob(ctx, args.access, args.jobCardId);
  const page = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", args.jobCardId))
    .paginate({ cursor: args.cursor, numItems: GUESTS_ON_A_PAGE });
  const guests = page.page.filter((guest) => travellerInGroupScope(scope, guest));
  return {
    cursor: page.isDone ? null : page.continueCursor,
    guests: await mapWithConcurrency(guests, READS_AT_ONCE, (guest) => importGuestOf(ctx, guest)),
  };
}

/** The number hashes inside the saved details of some guests, for a preview that needs many. */
export async function openImportPassportsHandler(
  ctx: QueryCtx,
  args: { access: PortalAccess; jobCardId: Id<"jobCards">; travellerIds: Id<"travellers">[] }
) {
  const { scope } = await requireWritableJob(ctx, args.access, args.jobCardId);
  return await mapWithConcurrency(args.travellerIds, READS_AT_ONCE, async (travellerId) => {
    const guest = await ctx.db.get("travellers", travellerId);
    const isTheirs =
      guest && guest.jobCardId === args.jobCardId && travellerInGroupScope(scope, guest);
    const saved = isTheirs ? await passportDetailsOf(ctx, travellerId) : null;
    return saved ? ((await payloadNumberHash(saved.encryptedPayload)) ?? null) : null;
  });
}

/** The Job Card's guests as the preview looks them up. */
export interface GuestIndex {
  byId: Map<Id<"travellers">, ImportGuest>;
  /** The guests with each saved import key. Two only when something went wrong: nobody is meant. */
  byImportKey: Map<string, ImportGuest[]>;
  /** The guests under each of their `sharedNameKeys`; one key may name several. */
  byName: Map<string, ImportGuest[]>;
  /** Every guest holding each passport number hash; two guests can hold the same one. */
  byPassportHash: Map<string, ImportGuest[]>;
  /** The hash of the number inside a guest's saved details. */
  openedHash: (guest: ImportGuest) => Promise<string | null>;
  /** The saved record of one guest, for the few that a row may mean. */
  passportOf: (travellerId: Id<"travellers">) => Promise<Doc<"passportDetails"> | null>;
  /** Guests whose details this function could not open any more. The answer has to wait for them. */
  unopened: Set<Id<"travellers">>;
}

function addTo(map: Map<string, ImportGuest[]>, key: string, guest: ImportGuest) {
  const guests = map.get(key);
  if (!guests) {
    map.set(key, [guest]);
  } else if (!guests.includes(guest)) {
    guests.push(guest);
  }
}

export function guestIndexOf(ctx: QueryCtx, pages: readonly ImportGuest[][]): GuestIndex {
  const read = new Map<Id<"travellers">, Promise<Doc<"passportDetails"> | null>>();
  const opened = new Map<Id<"travellers">, Promise<string | null>>();
  const unopened = new Set<Id<"travellers">>();
  const index: GuestIndex = {
    byId: new Map(),
    byImportKey: new Map(),
    byName: new Map(),
    byPassportHash: new Map(),
    openedHash: ({ _id, passport }) => {
      if (!passport || passport.openedHash !== undefined) {
        return Promise.resolve(passport?.openedHash ?? null);
      }
      const earlier = opened.get(_id);
      if (earlier) {
        return earlier;
      }
      if (opened.size >= OPENED_BY_A_PREVIEW) {
        unopened.add(_id);
        return Promise.resolve(null);
      }
      const hash = index
        .passportOf(_id)
        .then(async (saved) =>
          saved ? ((await payloadNumberHash(saved.encryptedPayload)) ?? null) : null
        );
      opened.set(_id, hash);
      return hash;
    },
    passportOf: (travellerId) => {
      const saved = read.get(travellerId) ?? passportDetailsOf(ctx, travellerId);
      read.set(travellerId, saved);
      return saved;
    },
    unopened,
  };
  for (const guest of pages.flat()) {
    index.byId.set(guest._id, guest);
    if (guest.importKey) {
      addTo(index.byImportKey, guest.importKey, guest);
    }
    for (const key of sharedNameKeys(guest)) {
      addTo(index.byName, key, guest);
    }
    if (guest.passport?.passportNumberHash) {
      addTo(index.byPassportHash, guest.passport.passportNumberHash, guest);
    }
  }
  return index;
}

/** The whole index in one function, for a caller that has no pages. */
export async function readGuestIndex(
  ctx: QueryCtx,
  jobCardId: Id<"jobCards">,
  scope: TravellerGroupScope
) {
  const onJob = await ctx.db
    .query("travellers")
    .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
    .collect();
  const guests = onJob.filter((guest) => travellerInGroupScope(scope, guest));
  return guestIndexOf(ctx, [
    await mapWithConcurrency(guests, READS_AT_ONCE, (guest) => importGuestOf(ctx, guest)),
  ]);
}
