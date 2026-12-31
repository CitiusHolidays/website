"use node";

import type {
  PassengerExportKind,
  PassengerExportPassportCounts,
} from "../../src/lib/portal/passengerExportContract";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import type { PortalAccess } from "./lib";
import { CRM_LIST_MAX_ROWS_READ } from "./paginationPolicy";
import { getPassengerExportPassportPageRef } from "./passengerExportFunctionReferences";
import {
  PASSENGER_EXPORT_COUNT_MAX_PAGES,
  PASSENGER_EXPORT_SOURCE_PAGE_SIZE,
} from "./passengerExportPolicy";
import { passportReadiness, passportTravelState } from "./passengerExportReadiness";
import { passportFactsOf } from "./passengerExportWorker";
import { indiaCalendarDate } from "./referenceTimePolicy";

/**
 * How ready a Job Card's passports are, one bounded page at a time, by the exceptions sheet's own
 * rules. Only numbers leave this action. Past the page limit the counts so far come back marked
 * incomplete.
 */
export async function countPassengerExportPassportsAction(
  ctx: ActionCtx,
  args: { access: PortalAccess; exportKind: PassengerExportKind; jobCardId: Id<"jobCards"> }
): Promise<PassengerExportPassportCounts> {
  const today = indiaCalendarDate(Date.now());
  const counts = {
    correctionRequired: 0,
    expiredOrTooClose: 0,
    noPassport: 0,
    notChecked: 0,
    notTravelling: 0,
    total: 0,
    verified: 0,
  };
  const countFrom = async (cursor: string | null, pagesLeft: number): Promise<boolean> => {
    if (pagesLeft === 0) {
      return false;
    }
    const page = await ctx.runQuery(getPassengerExportPassportPageRef, {
      ...args,
      paginationOpts: {
        cursor,
        maximumRowsRead: CRM_LIST_MAX_ROWS_READ,
        numItems: PASSENGER_EXPORT_SOURCE_PAGE_SIZE,
      },
    });
    counts.notTravelling += page.notTravelling;
    for (const guest of page.page) {
      const facts = passportFactsOf(guest);
      const state = passportTravelState(
        { expiryDate: facts.fields.expiryDate, travelDate: facts.travelDate },
        today
      );
      counts.total += 1;
      counts[passportReadiness(facts)] += 1;
      counts.expiredOrTooClose += state === "expired" || state === "tooClose" ? 1 : 0;
    }
    return page.isDone || (await countFrom(page.continueCursor, pagesLeft - 1));
  };
  const complete = await countFrom(null, PASSENGER_EXPORT_COUNT_MAX_PAGES);
  return { ...counts, complete };
}
