"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth, useQuery } from "convex/react";
import { AccountJourneysPanel } from "./AccountJourneysPanel";

/** The journeys with their reminders as the server has them now, not as the page came with them. */
export function LiveJourneysPanel({ reminders, ...journeys }) {
  const { isAuthenticated } = useConvexAuth();
  const live = useQuery(
    api.customerTripReminders.getMine,
    isAuthenticated ? { referenceNow: journeys.referenceNow } : "skip"
  );
  return <AccountJourneysPanel {...journeys} reminders={live ?? reminders} />;
}
