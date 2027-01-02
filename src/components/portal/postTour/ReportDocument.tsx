import { type PostTourReportContent, REPORT_PERFORMANCE } from "@convex/lib/postTourReportContent";
import type { ReactNode } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import { ReportSection } from "./ReportLayout";
import { CLOSURE_QUESTIONS, submissionDate } from "./reportQuestions";
import type { ReportView } from "./usePostTourReportDraft";

interface Answer {
  label: string;
  value: ReactNode;
  /** Takes the full width, for long text. */
  wide?: boolean;
}

export function Answers({ answers }: { answers: readonly Answer[] }) {
  return (
    <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2">
      {answers.map(({ label, value, wide }) => (
        <div className={`min-w-0 ${wide ? "sm:col-span-2" : ""}`} key={label}>
          <dt className="text-[length:var(--portal-meta-size)] text-brand-muted">{label}</dt>
          <dd
            className={`mt-0.5 max-w-prose whitespace-pre-line break-words text-sm leading-6 ${value ? "text-brand-dark" : "text-brand-muted"}`}
          >
            {value || "Not set"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const outOf = (rating: number | null, max: number) =>
  rating === null ? "" : `${rating} of ${max}`;

function supplierAnswers(suppliers: PostTourReportContent["suppliers"]): Answer[] {
  return suppliers.flatMap(({ category, followUp, rating }) => [
    { label: category, value: rating === "na" ? "N.A." : outOf(rating, 5) },
    ...(followUp
      ? [
          {
            label: `${category}: What went wrong, and would you recommend this supplier for future groups?`,
            value: followUp,
            wide: true,
          },
        ]
      : []),
  ]);
}

/** A report nobody here can edit, as text to read. It shows the stored snapshot, not the Job Card. */
export function ReportDocument({
  content,
  report,
  viewerName,
}: {
  content: PostTourReportContent;
  report: ReportView | null;
  viewerName: string;
}) {
  const { assessment, closure, tour } = content;
  return (
    <article aria-label="Internal post-tour report" data-report-id={report?.id ?? "new"}>
      <ReportSection number={1}>
        <Answers
          answers={[
            { label: "Client / Company", value: tour.client },
            { label: "Destination", value: tour.destination },
            {
              label: "Tour start date",
              value: tour.startDate && formatDisplayDate(tour.startDate),
            },
            { label: "Tour end date", value: tour.endDate && formatDisplayDate(tour.endDate) },
            { label: "Tour Manager", value: tour.tourManager },
            { label: "Number of guests", value: tour.guests },
            { label: "Programme type", value: tour.programme },
          ]}
        />
      </ReportSection>
      <ReportSection number={2}>
        <Answers
          answers={[
            ...REPORT_PERFORMANCE.map(([key, label]) => ({
              label,
              value: outOf(content.performance[key], 5),
            })),
            {
              label: "What were the three biggest highlights of the tour?",
              value: content.highlights,
              wide: true,
            },
          ]}
        />
      </ReportSection>
      <ReportSection number={3}>
        <Answers
          answers={[
            {
              label: "What worked well? (Hits)",
              value: content.hits.join("\n") || "Nothing selected",
            },
            {
              label: "What needs improvement? (Misses)",
              value: content.misses.join("\n") || "Nothing selected",
            },
            {
              label: "Describe the most important issue encountered",
              value: content.issue,
              wide: true,
            },
            { label: "How was the issue resolved?", value: content.resolution, wide: true },
            {
              label: "What should we do differently next time?",
              value: content.nextTime,
              wide: true,
            },
          ]}
        />
      </ReportSection>
      <ReportSection number={4}>
        <Answers answers={supplierAnswers(content.suppliers)} />
      </ReportSection>
      <ReportSection number={5}>
        <Answers
          answers={[
            ...CLOSURE_QUESTIONS.map(([key, label]) => ({ label, value: closure[key] })),
            { label: "Billing and supplier closure completed?", value: closure.billing },
            ...(closure.pendingDetails
              ? [
                  {
                    label:
                      "Amount, reason and responsible person for anything additional or pending",
                    value: closure.pendingDetails,
                    wide: true,
                  },
                ]
              : []),
          ]}
        />
      </ReportSection>
      <ReportSection number={6}>
        <Answers
          answers={[
            { label: "Overall tour rating", value: outOf(assessment.rating, 10) },
            { label: "Overall status", value: assessment.status },
            {
              label: "Repeat this destination and itinerary for a similar group?",
              value: assessment.repeat,
            },
            {
              label: "Top three learnings for future trips",
              value: assessment.learnings,
              wide: true,
            },
            { label: "Prepared by", value: report?.preparedBy ?? viewerName },
            { label: "Date of submission", value: submissionDate(report) },
          ]}
        />
      </ReportSection>
    </article>
  );
}
