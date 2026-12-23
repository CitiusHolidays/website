"use client";

import { useSearchParams } from "next/navigation";
import { useLayoutEffect } from "react";
import type { RecordKind } from "@/lib/portal/recordLink";

export type FeedbackViewName = "travellers" | "managers" | "report";

/** One tour's feedback in the drawer. Its id is the Job Card's. */
export const FEEDBACK_KIND = "tourFeedback" satisfies RecordKind;
/** The id under which the drawer shows what came in last, for any tour. */
export const LATEST_FEEDBACK_ID = "latest";
const REPORT_PREFIX = "report-";

/** The report an id names, for a drawer opened from a submission alert; null for a Job Card's id. */
export const reportOf = (id: string) =>
  id.startsWith(REPORT_PREFIX) ? id.slice(REPORT_PREFIX.length) : null;

function feedbackView(value: string | null): FeedbackViewName {
  return value === "travellers" || value === "managers" ? value : "report";
}

function replaceAddress(params: URLSearchParams) {
  window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
}

/**
 * The view in the address, beside the drawer's own `open` and `id`. Links into this page name a Job
 * Card (`?jobCardId=`) or a report (`?reportId=`), in alerts already sent too: they become the
 * drawer's address in place, so Back still leads to where the link was.
 */
export function useFeedbackLocation() {
  const params = useSearchParams();
  const jobCardId = params.get("jobCardId");
  const reportId = params.get("reportId");
  // A Job Card named in the address decides which report is shown, as it always has.
  const linkedId = jobCardId || (reportId ? `${REPORT_PREFIX}${reportId}` : "");
  useLayoutEffect(() => {
    if (linkedId) {
      const next = new URLSearchParams(window.location.search);
      next.delete("jobCardId");
      next.delete("reportId");
      next.set("open", FEEDBACK_KIND);
      next.set("id", linkedId);
      replaceAddress(next);
    }
  }, [linkedId]);
  return {
    setView: (view: FeedbackViewName) => {
      const next = new URLSearchParams(window.location.search);
      next.set("view", view);
      replaceAddress(next);
    },
    view: feedbackView(params.get("view")),
  };
}
