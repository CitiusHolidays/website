import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import { type PostTourReportContent, REPORT_PERFORMANCE } from "@convex/lib/postTourReportContent";
import { formatDisplayDate } from "@/lib/formatDate";
import type { ReportView } from "./usePostTourReportDraft";

export const CLOSURE_QUESTIONS = [
  ["additionalCost", "Unexpected additional cost?"],
  ["budgetVariation", "Cost variation against approved budget?"],
  ["refundPending", "Refund or recovery pending?"],
] as const;

const RATE = "Choose a rating.";
const ANSWER = "Choose an option.";

/** The choices still blank on submit, by field. Text and dates state their own rules. */
export function reportFieldProblems({
  assessment,
  closure,
  performance,
  suppliers,
}: PostTourReportContent) {
  return {
    ...Object.fromEntries(
      REPORT_PERFORMANCE.map(([key]) => [key, performance[key] === null ? RATE : null])
    ),
    ...Object.fromEntries(
      suppliers.map(({ category, rating }) => [
        category,
        rating === null ? "Choose a rating or N.A." : null,
      ])
    ),
    ...Object.fromEntries(CLOSURE_QUESTIONS.map(([key]) => [key, closure[key] ? null : ANSWER])),
    billing: closure.billing ? null : ANSWER,
    rating: assessment.rating === null ? RATE : null,
    repeat: assessment.repeat ? null : ANSWER,
    status: assessment.status ? null : ANSWER,
  };
}

export function submissionDate(report: ReportView | null) {
  return report?.submittedAt
    ? formatDisplayDate(indiaCalendarDate(report.submittedAt))
    : "Recorded when you submit";
}
