"use client";

import { api } from "@convex/_generated/api";
import { useQueries } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import type { ServerList } from "./itemEdits";

export type Progress = NonNullable<FunctionReturnType<typeof api.crm.travellerChecklists.progress>>;
export type Order = NonNullable<FunctionReturnType<typeof api.crm.travellerChecklists.order>>;

/** Keeps the last good answer, so a refused or repeated read never takes a form away with its text. */
function useKept<Answer>(answer: Answer | Error | undefined) {
  const [kept, setKept] = useState<Answer | undefined>();
  const good = answer instanceof Error ? undefined : answer;
  if (good !== undefined && good !== kept) {
    setKept(good);
  }
  return good ?? kept;
}

const totalsOf = ({ items, travellers }: Order): Progress => ({
  behindCount: travellers.filter(({ behind }) => behind > 0).length,
  items,
  travellerCount: travellers.length,
});

/**
 * The trip's list and how far travellers are. The travellers' page reads their order, which has the
 * same counts in it, so the trip is never read twice. A refusal comes back as a value: thrown while
 * drawing, as `useQuery` does, it would take the part away with what is typed in it.
 */
export function useChecklist(
  jobCardId: string,
  { editing, page }: { editing: boolean; page: boolean }
) {
  const today = useActiveLocalReferenceDate(true);
  const dated = { jobCardId, today };
  const answers = useQueries({
    list: { args: { jobCardId }, query: api.crm.travellerChecklists.editor },
    ...(page && !editing
      ? { order: { args: dated, query: api.crm.travellerChecklists.order } }
      : { progress: { args: dated, query: api.crm.travellerChecklists.progress } }),
  });
  // SAFETY: `useQueries` gives each query's own answer, an Error, or undefined while it waits.
  const list = answers.list as Error | ServerList | undefined;
  // SAFETY: as above.
  const progress = answers.progress as Error | Progress | null | undefined;
  // SAFETY: as above.
  const order = answers.order as Error | Order | null | undefined;
  const keptOrder = useKept(order);
  const keptProgress = useKept(progress instanceof Error ? null : progress);
  return {
    list: useKept(list),
    /** Undefined while it loads, null when nothing is published. */
    order: keptOrder,
    /** Why the travellers cannot be listed, for example because the trip is too large. */
    orderRefused: order instanceof Error ? order : null,
    /** Undefined while it loads, null when nothing is published or the trip is too large to count. */
    progress: keptOrder && page ? totalsOf(keptOrder) : keptProgress,
    refused: list instanceof Error,
  };
}
