"use client";

import { api } from "@convex/_generated/api";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useMemo, useState } from "react";

export type TripPage = FunctionReturnType<typeof api.crm.destinationGuides.forTrip>;

/**
 * The page and note of one trip. A read that is refused after the first one leaves what was there:
 * thrown while drawing, as `useQuery` does, it would take a note that is being typed away with it.
 */
export function useTripPage(jobCardId: string) {
  const asked = useMemo(
    () => ({ trip: { args: { jobCardId }, query: api.crm.destinationGuides.forTrip } }),
    [jobCardId]
  );
  // SAFETY: the one query asked for here is `forTrip`, and `useQueries` gives its answer or an Error.
  const answer = useQueries(asked).trip as Error | TripPage | undefined;
  const [last, setLast] = useState<TripPage>();
  if (answer instanceof Error) {
    if (!last) {
      throw answer;
    }
    return { refused: true, trip: last };
  }
  if (answer && answer !== last) {
    setLast(answer);
  }
  return { refused: false, trip: answer };
}
