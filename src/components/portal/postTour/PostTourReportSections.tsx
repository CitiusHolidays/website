"use client";

import {
  type PostTourReportContent,
  REPORT_HITS,
  REPORT_MISSES,
  REPORT_PERFORMANCE,
  REPORT_PROGRAMMES,
  reportNeedsClosureDetails,
} from "@convex/lib/postTourReportContent";
import { PortalDateInput } from "@/components/portal/PortalDateInput";
import { FormFact } from "@/components/portal/PortalModalForm";
import {
  CheckList,
  Choices,
  Comment,
  Field,
  reportFieldClass,
  Section,
} from "./PostTourReportFields";
import { CLOSURE_QUESTIONS, submissionDate } from "./reportQuestions";
import type { ReportView } from "./usePostTourReportDraft";

const FIVE_POINTS = [1, 2, 3, 4, 5];
const TEN_POINTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const TOUR_TEXT_FIELDS = [
  ["client", "Client / Company *"],
  ["destination", "Destination *"],
  ["startDate", "Tour start date *"],
  ["endDate", "Tour end date *"],
  ["tourManager", "Tour Manager *"],
] as const;
type Supplier = PostTourReportContent["suppliers"][number];

interface ReportSectionProps {
  change: (next: PostTourReportContent) => void;
  draft: PostTourReportContent;
}

function yesNoAnswer(value: string): "Yes" | "No" | "" {
  if (value === "Yes" || value === "No") {
    return value;
  }
  return "";
}
function billingAnswer(value: string): "Completed" | "Pending" | "" {
  if (value === "Completed" || value === "Pending") {
    return value;
  }
  return "";
}
function ratingCaption(value: number) {
  if (value === 1) {
    return " · Poor";
  }
  if (value === 5) {
    return " · Excellent";
  }
  return "";
}
function supplierRating(value: string): Supplier["rating"] {
  if (value === "na") {
    return "na";
  }
  return value ? Number(value) : null;
}
function optionalNumber(value: string) {
  return value ? Number(value) : null;
}
/** A score of 1 or 2 asks for a follow-up; other scores drop any earlier one. */
function needsSupplierFollowUp(rating: Supplier["rating"]) {
  return rating !== "na" && rating !== null && rating <= 2;
}
function rateSupplier(row: Supplier, rating: Supplier["rating"]): Supplier {
  return { ...row, followUp: needsSupplierFollowUp(rating) ? row.followUp : "", rating };
}

const ratingOptions = (points: readonly number[]) =>
  points.map((value) => ({ label: `${value}${ratingCaption(value)}`, value: String(value) }));

export function TourDetailsSection({
  change,
  draft,
  idPrefix,
}: ReportSectionProps & { idPrefix: string }) {
  const tour = (key: keyof PostTourReportContent["tour"], value: string | number | null) =>
    change({ ...draft, tour: { ...draft.tour, [key]: value } });
  return (
    <Section
      help="Details start from this Job Card. Check them before you submit: later changes to the Job Card do not change the report."
      number={1}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        {TOUR_TEXT_FIELDS.map(([key, label]) => (
          <Field key={key} label={label}>
            {key === "startDate" || key === "endDate" ? (
              <PortalDateInput
                aria-label={label}
                id={`${idPrefix}-${key}`}
                name={key}
                onChange={(value: string) => tour(key, value)}
                required
                value={draft.tour[key]}
              />
            ) : (
              <input
                className={reportFieldClass}
                maxLength={200}
                onChange={(event) => tour(key, event.target.value)}
                required
                type="text"
                value={draft.tour[key]}
              />
            )}
          </Field>
        ))}
        <Field label="Number of guests *">
          <input
            className={reportFieldClass}
            max={100_000}
            min={1}
            onChange={(event) => tour("guests", optionalNumber(event.target.value))}
            required
            step={1}
            type="number"
            value={draft.tour.guests ?? ""}
          />
        </Field>
        <Choices
          label="Programme type"
          onChange={(value) => tour("programme", value)}
          options={REPORT_PROGRAMMES}
          value={draft.tour.programme}
        />
      </div>
    </Section>
  );
}

export function PerformanceSection({ change, draft }: ReportSectionProps) {
  return (
    <Section help="Rate each question from 1, Poor, to 5, Excellent." number={2}>
      <div className="grid gap-5 sm:grid-cols-2">
        {REPORT_PERFORMANCE.map(([key, label]) => (
          <Choices
            fieldKey={key}
            key={key}
            label={label}
            onChange={(value) =>
              change({
                ...draft,
                performance: { ...draft.performance, [key]: optionalNumber(value) },
              })
            }
            options={ratingOptions(FIVE_POINTS)}
            placeholder="Choose a rating..."
            value={String(draft.performance[key] ?? "")}
          />
        ))}
      </div>
      <Comment
        label="What were the three biggest highlights of the tour?"
        onChange={(highlights) => change({ ...draft, highlights })}
        required
        value={draft.highlights}
      />
    </Section>
  );
}

export function HitMissSection({ change, draft }: ReportSectionProps) {
  const hasMisses = draft.misses.length > 0;
  return (
    <Section
      help="Select all that apply. Leave a list blank if there are no items to report."
      number={3}
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <CheckList
          label="What worked well? (Hits)"
          onChange={(hits) => change({ ...draft, hits })}
          options={REPORT_HITS}
          selected={draft.hits}
        />
        <CheckList
          label="What needs improvement? (Misses)"
          onChange={(misses) => change({ ...draft, misses })}
          options={REPORT_MISSES}
          selected={draft.misses}
        />
      </div>
      <Comment
        label="Describe the most important issue encountered"
        onChange={(issue) => change({ ...draft, issue })}
        required={hasMisses}
        value={draft.issue}
      />
      <Comment
        label="How was the issue resolved?"
        onChange={(resolution) => change({ ...draft, resolution })}
        required={hasMisses}
        value={draft.resolution}
      />
      <Comment
        label="What should we do differently next time?"
        onChange={(nextTime) => change({ ...draft, nextTime })}
        required={hasMisses}
        value={draft.nextTime}
      />
    </Section>
  );
}

function SupplierRow({
  index,
  onChange,
  supplier,
}: {
  index: number;
  onChange: (index: number, update: (row: Supplier) => Supplier) => void;
  supplier: Supplier;
}) {
  return (
    <>
      <Choices
        fieldKey={supplier.category}
        label={supplier.category}
        onChange={(value) => {
          const rating = supplierRating(value);
          onChange(index, (row) => rateSupplier(row, rating));
        }}
        options={[...ratingOptions(FIVE_POINTS), { label: "N.A.", value: "na" }]}
        value={String(supplier.rating ?? "")}
      />
      {needsSupplierFollowUp(supplier.rating) ? (
        <div className="sm:col-span-2">
          <Comment
            label={`${supplier.category}: What went wrong, and would you recommend this supplier for future groups?`}
            onChange={(followUp) => onChange(index, (row) => ({ ...row, followUp }))}
            required
            value={supplier.followUp}
          />
        </div>
      ) : null}
    </>
  );
}

export function SupplierSection({ change, draft }: ReportSectionProps) {
  const updateSupplier = (index: number, update: (row: Supplier) => Supplier) =>
    change({
      ...draft,
      suppliers: draft.suppliers.map((row, i) => (i === index ? update(row) : row)),
    });
  return (
    <Section help="Choose 1 to 5, or N.A. A score of 1 or 2 needs a short follow-up." number={4}>
      <div className="grid gap-5 sm:grid-cols-2">
        {draft.suppliers.map((supplier, index) => (
          <SupplierRow
            index={index}
            key={supplier.category}
            onChange={updateSupplier}
            supplier={supplier}
          />
        ))}
      </div>
    </Section>
  );
}

export function ClosureSection({ change, draft }: ReportSectionProps) {
  const closure = (next: Partial<PostTourReportContent["closure"]>) =>
    change({ ...draft, closure: { ...draft.closure, ...next } });
  return (
    <Section number={5}>
      <div className="grid gap-5 sm:grid-cols-2">
        {CLOSURE_QUESTIONS.map(([key, label]) => (
          <Choices
            fieldKey={key}
            key={key}
            label={label}
            onChange={(value) => closure({ [key]: yesNoAnswer(value) })}
            options={["No", "Yes"]}
            value={draft.closure[key]}
          />
        ))}
        <Choices
          fieldKey="billing"
          label="Billing and supplier closure completed?"
          onChange={(value) => closure({ billing: billingAnswer(value) })}
          options={["Completed", "Pending"]}
          value={draft.closure.billing}
        />
      </div>
      {reportNeedsClosureDetails(draft.closure) ? (
        <Comment
          label="Amount, reason and responsible person for anything additional or pending"
          onChange={(pendingDetails) => closure({ pendingDetails })}
          required
          value={draft.closure.pendingDetails}
        />
      ) : null}
    </Section>
  );
}

export function AssessmentSection({
  change,
  draft,
  report,
  viewerName,
}: ReportSectionProps & { report: ReportView | null; viewerName: string }) {
  const assessment = (next: Partial<PostTourReportContent["assessment"]>) =>
    change({ ...draft, assessment: { ...draft.assessment, ...next } });
  return (
    <Section number={6}>
      <div className="grid gap-5 sm:grid-cols-2">
        <Choices
          fieldKey="rating"
          label="Overall tour rating, 1 to 10"
          onChange={(value) => assessment({ rating: optionalNumber(value) })}
          options={TEN_POINTS.map(String)}
          value={String(draft.assessment.rating ?? "")}
        />
        <Choices
          fieldKey="status"
          label="Overall status"
          onChange={(status) => assessment({ status })}
          options={["Excellent", "Good", "Needs Improvement"]}
          value={draft.assessment.status}
        />
        <Choices
          fieldKey="repeat"
          label="Repeat this destination and itinerary for a similar group?"
          onChange={(repeat) => assessment({ repeat })}
          options={["Yes", "Yes, with changes", "No"]}
          value={draft.assessment.repeat}
        />
      </div>
      <Comment
        label="Top three learnings for future trips"
        onChange={(learnings) => assessment({ learnings })}
        required
        value={draft.assessment.learnings}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <FormFact detail={undefined} label="Prepared by" value={report?.preparedBy ?? viewerName} />
        <FormFact detail={undefined} label="Date of submission" value={submissionDate(report)} />
      </div>
    </Section>
  );
}
