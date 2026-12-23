import { api } from "@convex/_generated/api";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { StageTotals } from "./stageTotals";

/**
 * Queries per stage of one pipeline. Undefined while loading, or while `active` is false. Any change
 * to an open Query recounts every stage, so call it only where a stage bar is on screen.
 */
export function usePipelineStageTotals(
  pipeline: "contracting" | "sales",
  active: boolean
): StageTotals | undefined {
  return useQuery(api.crm.queries.stageTotals, active ? { pipeline } : "skip");
}

export function useSalesStageTotals(active: boolean): StageTotals | undefined {
  return usePipelineStageTotals("sales", active);
}
