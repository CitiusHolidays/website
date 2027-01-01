import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect } from "react";
import { useOperations } from "./operationsContext";

export type Hotel = FunctionReturnType<typeof api.crm.ops.listHotels>["page"][number];
const AT_ONCE = 100;

/** Every hotel this person may see, or those of one trip. Undefined until the last one is here. */
export function useTripHotels(jobCardId?: string): readonly Hotel[] | undefined {
  const { reader } = useOperations();
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.ops.listHotels,
    reader.seesHotels ? { jobCardId } : "skip",
    { initialNumItems: AT_ONCE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status]);
  return status === "Exhausted" ? results : undefined;
}
