"use client";

import { api } from "@convex/_generated/api";
import { usePaymentsWaiting } from "@/components/portal/paymentReview/usePaymentsWaiting";
import { homeTrendMeasure } from "@/lib/portal/dashboardPersona";
import { useHomeRead } from "./useHomeRead";

/** Opens only the reads whose blocks this home shows. */
export function useHomeData({ blocks, dateRange, personaId, signedIn, today }) {
  const when = (id, args) => (blocks.has(id) ? args : "skip");
  const lane = blocks.has("costing") ? "contracting" : "sales";
  const showsQueries = blocks.has("needs") || blocks.has("costing");
  const queries = useHomeRead(
    api.crm.dashboard.getHomeQueries,
    showsQueries ? { lane } : "skip",
    signedIn
  );
  const decisions = useHomeRead(
    api.crm.dashboard.getHomeDecisions,
    when("decisions", {}),
    signedIn
  );
  const overdue = useHomeRead(
    api.crm.dashboard.getHomeOverdue,
    when("overdue", { referenceDate: today }),
    signedIn
  );
  const payments = usePaymentsWaiting(blocks.has("payments"), signedIn);
  const departures = useHomeRead(
    api.crm.dashboard.getHomeDepartures,
    when("departures", { referenceDate: today }),
    signedIn
  );
  const leave = useHomeRead(
    api.crm.dashboard.getHomeLeave,
    blocks.has("leave") || blocks.has("away") ? { referenceDate: today } : "skip",
    signedIn
  );
  const trend = useHomeRead(
    api.crm.dashboard.getHomeTrend,
    when("trend", { measure: homeTrendMeasure(personaId), referenceDate: today }),
    signedIn
  );
  const changes = useHomeRead(
    api.crm.dashboard.getPortalDashboardActivity,
    when("changes", { dateRange }),
    signedIn
  );
  const workload = useHomeRead(
    api.crm.dashboard.getPortalDashboardCapacity,
    blocks.has("workload") || blocks.has("team") ? { dateRange } : "skip",
    signedIn
  );
  return { changes, decisions, departures, leave, overdue, payments, queries, trend, workload };
}
