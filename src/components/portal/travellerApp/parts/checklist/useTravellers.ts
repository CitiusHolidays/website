"use client";

import { api } from "@convex/_generated/api";
import { useQueries } from "convex/react";
import { useState } from "react";
import {
  ALL_GROUPS,
  countsOf,
  groupsOf,
  heldList,
  inParts,
  listed,
  ROWS_AT_A_TIME,
  type TravellerId,
  type TravellerRow,
  type Who,
} from "./gridData";
import type { Order } from "./useChecklist";

const partKey = (index: number) => `part-${index}`;

/** In fixed parts, so that showing more reads only the travellers who are new on screen. */
const rowRequests = (jobCardId: string, ids: readonly TravellerId[]) =>
  Object.fromEntries(
    inParts(ids, ROWS_AT_A_TIME).map((travellerIds, index) => [
      partKey(index),
      { args: { jobCardId, travellerIds }, query: api.crm.travellerChecklists.rows },
    ])
  );

function useRows(jobCardId: string, ids: readonly TravellerId[]) {
  const answers = useQueries(rowRequests(jobCardId, ids));
  const given = Array.from(
    { length: Math.ceil(ids.length / ROWS_AT_A_TIME) },
    // SAFETY: `useQueries` gives each query's own answer, an Error, or undefined while it waits.
    (_, index) => answers[partKey(index)] as Error | TravellerRow[] | undefined
  );
  const good = given.filter((answer) => Array.isArray(answer));
  const [seen, setSeen] = useState<{
    good: readonly TravellerRow[][];
    rows: ReadonlyMap<TravellerId, TravellerRow>;
  }>({ good: [], rows: new Map() });
  let { rows } = seen;
  if (
    good.length !== seen.good.length ||
    good.some((answer, index) => answer !== seen.good[index])
  ) {
    // Someone already read keeps their row while the order around them is asked for again.
    rows = new Map([...seen.rows, ...good.flat().map((row) => [row.travellerId, row] as const)]);
    setSeen({ good, rows });
  }
  return {
    failed: given.some((answer) => answer instanceof Error),
    loading: given.some((answer) => answer === undefined),
    rows,
  };
}

/**
 * Who is on screen, and in which order. The order is held while someone works: marking a traveller
 * leaves the row where it is, and "Sort again" brings the new order when it is wanted.
 */
export function useTravellers(jobCardId: string, { travellers }: Order) {
  const [who, setWho] = useState<Who>("behind");
  const [group, setGroup] = useState(ALL_GROUPS);
  const [most, setMost] = useState(ROWS_AT_A_TIME);
  const [held, setHeld] = useState<readonly TravellerId[]>(() => listed(travellers, who, group));
  const groups = groupsOf(travellers);
  const { ids, moved, now, shown } = heldList(
    { held, most, now: listed(travellers, who, group) },
    travellers
  );
  const { failed, loading, rows } = useRows(jobCardId, shown);
  const show = (nextWho: Who, nextGroup: string) => {
    setWho(nextWho);
    setGroup(nextGroup);
    setMost(ROWS_AT_A_TIME);
    setHeld(listed(travellers, nextWho, nextGroup));
  };
  return {
    counts: countsOf(travellers, group),
    failed,
    group,
    groups,
    ids,
    loading,
    /** The order here is no longer the server's. */
    moved,
    rows,
    setGroup: (next: string) => show(who, next),
    setWho: (next: Who) => show(next, group),
    showMore: () => setMost(most + ROWS_AT_A_TIME),
    shown,
    sortAgain: () => setHeld(now),
    who,
  };
}

export type Travellers = ReturnType<typeof useTravellers>;
