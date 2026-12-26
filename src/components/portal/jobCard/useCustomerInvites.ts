import { api } from "@convex/_generated/api";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";

type InviteRead = FunctionReturnType<typeof api.customerTripInvites.listForJobCard>;

export interface CustomerInvites extends InviteRead {
  help: string;
}

/** Customer app invites for a trip (ADR 0020). Undefined while they load. */
export function useCustomerInvites(jobCardId: string): CustomerInvites | undefined {
  const [referenceNow] = useState(() => Date.now());
  const data = useTrackedQuery(api.customerTripInvites.listForJobCard, { jobCardId, referenceNow });
  if (!data) {
    return;
  }
  // Only travellers recorded as adults can be invited; unknown age is never treated as adult.
  const adults = data.rows.filter((row) => row.inviteBlockedReason === null).length;
  const joined = data.rows.filter((row) => row.appAccess === "joined").length;
  return {
    ...data,
    help: `${joined} of ${adults} adults use the Citius Holidays app. The trip shows in the app only while the app pilot is on. Each link works once and expires after 30 days.`,
  };
}
