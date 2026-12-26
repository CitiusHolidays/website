import type { QueryCtx } from "../_generated/server";
import { canSeeAllCementRecords, canSeeAllPortalRecords, isHead, type PortalAccess } from "./lib";
import {
  ownsAuthRecord,
  ownsNamedRecord,
  ownsStaffRecord,
  type QueryVisibilityRecord,
} from "./lib/recordScope";
import { applyCrmCreatedAtIndexRange, applyCrmCursorFilters } from "./paginationPolicy";

/** Whose work a query is on a home: the person who sells it, or the one who costs it. */
export type HomeQueryLane = "contracting" | "sales";

/** Directors, Admin and Heads see their department's queries; everyone else reads their own. */
export const readsDepartment = (access: PortalAccess) =>
  canSeeAllPortalRecords(access) || isHead(access) || canSeeAllCementRecords(access);

/** Whether the home of this person, and the list behind it, count the query as their work. */
export function isInLane(access: PortalAccess, query: QueryVisibilityRecord, lane: HomeQueryLane) {
  if (readsDepartment(access)) {
    return true;
  }
  // A name decides only on older queries, which name an owner without an id.
  return lane === "sales"
    ? ownsAuthRecord(access, query.salesOwnerId) ||
        ownsAuthRecord(access, query.createdBy) ||
        (!query.salesOwnerId && ownsNamedRecord(access, query.salesOwnerName))
    : ownsStaffRecord(access, query.contractingOwnerId) ||
        (!query.contractingOwnerId && ownsNamedRecord(access, query.contractingOwnerName));
}

interface CreatedRange {
  createdAtFrom?: number;
  createdAtTo?: number;
}

/**
 * One person's queries through the indexes on who owns them, each query in one range only. The last
 * range holds the older queries that name somebody without an id, so `isInLane` still decides.
 */
export function laneRanges(
  ctx: QueryCtx,
  access: PortalAccess,
  lane: HomeQueryLane,
  created: CreatedRange
) {
  const { authUserId, staffId } = access;
  const queries = () => ctx.db.query("queries");
  if (lane === "contracting") {
    const named = applyCrmCursorFilters(
      queries()
        .withIndex("by_contractingOwnerId_and_contractingOwnerName", (q) =>
          q.eq("contractingOwnerId", undefined).gt("contractingOwnerName", "")
        )
        .order("desc"),
      created
    );
    return staffId
      ? [
          queries()
            .withIndex("by_contractingOwnerId_and_createdAt", (q) =>
              applyCrmCreatedAtIndexRange(q.eq("contractingOwnerId", staffId), created)
            )
            .order("desc"),
          named,
        ]
      : [named];
  }
  const named = applyCrmCursorFilters(
    queries()
      .withIndex("by_salesOwnerId_and_salesOwnerName", (q) =>
        q.eq("salesOwnerId", undefined).gt("salesOwnerName", "")
      )
      .order("desc"),
    created
  );
  return authUserId
    ? [
        queries()
          .withIndex("by_salesOwnerId_and_createdAt", (q) =>
            applyCrmCreatedAtIndexRange(q.eq("salesOwnerId", authUserId), created)
          )
          .order("desc"),
        applyCrmCursorFilters(
          queries()
            .withIndex("by_createdBy", (q) => q.eq("createdBy", authUserId))
            .order("desc"),
          created
        ).filter((q) => q.neq(q.field("salesOwnerId"), authUserId)),
        named.filter((q) => q.neq(q.field("createdBy"), authUserId)),
      ]
    : [named];
}
