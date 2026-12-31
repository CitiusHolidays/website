import { api } from "@convex/_generated/api";
import { useHomeRead } from "@/components/portal/dashboard/useHomeRead";
import { propertiesWhen } from "../../../lib/runtimeValues";
import { useActiveLocalReferenceDate } from "./usePortalReferenceClock";

/**
 * The totals every home shares. A coverage read that fails only leaves its notice out. Each home opens the reads for its own blocks in
 * `useHomeData`.
 */
export function useDashboardSummary(
  allowed: boolean | undefined,
  canFetch: boolean | undefined,
  dateRange: { from?: string; to?: string } | undefined,
  referenceNow: number,
  shouldLoad: boolean
) {
  const signedIn = Boolean(canFetch);
  const open = Boolean(allowed && shouldLoad);
  const referenceDate = useActiveLocalReferenceDate(open);
  const summary = useHomeRead(
    api.crm.dashboard.getPortalSummary,
    open ? { dateRange, referenceDate, referenceNow } : "skip",
    signedIn
  );
  const { data: coverage } = useHomeRead(
    api.crm.dashboard.getPortalMetricCoverage,
    open ? { dateRange, referenceNow } : "skip",
    signedIn
  );
  return {
    ...summary,
    data: summary.data && {
      ...summary.data,
      ...propertiesWhen(coverage, () => ({ aggregateCoverage: coverage })),
    },
  };
}
