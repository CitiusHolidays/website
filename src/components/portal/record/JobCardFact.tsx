"use client";

import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { RecordJobCard } from "./RecordParts";
import type { RecordWorkspace } from "./recordTypes";

/** The row's Job Card by its code, as a link for those who may read Job Cards. */
export function JobCardFact({
  has,
  row,
}: {
  has: RecordWorkspace["has"];
  row: { jobCardId?: null | string; jobCode?: string };
}) {
  return <RecordJobCard code={row.jobCode} id={row.jobCardId} linked={has(P.VIEW_JOB_CARDS)} />;
}
