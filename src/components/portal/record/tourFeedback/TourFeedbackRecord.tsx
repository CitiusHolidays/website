"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import { type ReactNode, useState } from "react";
import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import {
  FEEDBACK_JOB_COLUMNS,
  type FeedbackJobRow,
  jobDates,
} from "../../postTour/feedbackJobColumns";
import type { FeedbackJob } from "../../postTour/PostTourFeedbackView";
import { StructuredPostTourReport } from "../../postTour/StructuredPostTourReport";
import { TeamNotes } from "../../postTour/TeamNotes";
import { TravelerFeedbackPanel } from "../../postTour/TravelerFeedbackPanel";
import { type FeedbackViewName, reportOf } from "../../postTour/useFeedbackLocation";
import type { ReportWorkspace } from "../../postTour/usePostTourReportDraft";
import { editedLine } from "../editedLine";
import { RecordGate } from "../ListRecord";
import { RecordBody, RecordHeader, RecordTitle } from "../RecordDocument";
import { listedRow } from "../useRecordRow";

/** Short, so that a phone has room for the Job Card's code beside it. */
const AREA = "Feedback";
const NOUN = "tour";
const FETCHING = { canFetch: true };
const TRAVELLERS = { label: "Traveller feedback", value: "travellers" } as const;
const MANAGERS = { label: "Earlier team notes", value: "managers" } as const;
const TOUR_VIEWS = [
  { label: "Internal tour report", value: "report" },
  TRAVELLERS,
  MANAGERS,
] as const;
const LATEST_VIEWS = [TRAVELLERS, MANAGERS] as const;
const ASSIGNMENT = FEEDBACK_JOB_COLUMNS.find(({ id }) => id === "assigned");

interface ViewProps {
  onChangeView: (view: FeedbackViewName) => void;
  view: FeedbackViewName;
}

/**
 * The view that is open. One that was opened stays under the others, so a note being written, or a
 * link that is shown once, is still there on the way back.
 */
function FeedbackViews<View extends FeedbackViewName>({
  onChangeView,
  options,
  panels,
  view,
}: {
  onChangeView: (view: View) => void;
  options: readonly { label: string; value: View }[];
  panels: Record<View, ReactNode>;
  view: View;
}) {
  const [opened, setOpened] = useState<readonly View[]>([view]);
  if (!opened.includes(view)) {
    setOpened([...opened, view]);
  }
  return (
    <>
      <div className="@container mt-5 mb-6">
        {/* The narrowest drawer beside a list has no room for three names on one line: they wrap, as on a phone. */}
        <div className="@max-md:[&_button]:min-w-0 @max-md:[&_button]:flex-1 @max-md:[&_button]:whitespace-normal @max-md:[&_button]:px-1 @max-md:[&_button]:leading-4 @max-md:[&_fieldset]:w-full">
          <PortalViewToggle
            fill
            label="Feedback view"
            onChange={onChangeView}
            options={options}
            value={view}
          />
        </div>
      </div>
      {opened.map((name) => (
        <div hidden={name !== view} key={name}>
          {panels[name]}
        </div>
      ))}
    </>
  );
}

/** The tour as its report has it, for someone who may read the report and not the Job Card. */
function jobOfReport({ initial, jobCardId, jobCode }: ReportWorkspace): FeedbackJob {
  return {
    canCompose: false,
    clientName: initial.tour.client,
    destination: initial.tour.destination,
    jobCardId,
    jobCode,
    travelEndDate: initial.tour.endDate,
    travelStartDate: initial.tour.startDate,
  };
}

/** What was said about one tour: the internal report, the travellers' answers and the team's notes. */
export function TourFeedbackRecord({
  id,
  jobs,
  onChangeView,
  view,
}: ViewProps & {
  /** A Job Card's id, or a report's as `reportOf` reads it. */
  id: string;
  jobs: readonly FeedbackJobRow[] | undefined;
}) {
  const reportId = reportOf(id);
  const report = useQuery(
    api.crm.postTourReports.workspace,
    reportId ? { reportId } : { jobCardId: id }
  );
  const jobCardId = reportId ? report?.jobCardId : id;
  const listed = jobCardId ? listedRow(jobs, jobCardId) : undefined;
  const read = useQuery(
    api.crm.postTourFeedback.getJobContext,
    jobCardId && !listed ? { jobCardId } : "skip"
  );
  // A report link whose report is gone has no Job Card to look up.
  const asked = reportId && report === null ? null : (listed ?? read);
  const job = asked === null && report ? jobOfReport(report) : asked;
  return (
    <RecordGate<FeedbackJob>
      area={AREA}
      noun={NOUN}
      readable
      row={asked === null && report === undefined ? undefined : job}
      workspace={FETCHING}
    >
      {(tour) => (
        <>
          <RecordHeader
            area={AREA}
            code={tour.jobCode}
            edited={editedLine(report?.report?.updatedAt)}
            noun={NOUN}
            state={ASSIGNMENT?.render({ ...tour, id: tour.jobCardId })}
          />
          <RecordBody>
            <RecordTitle
              chips={[
                { id: "destination", label: tour.destination },
                { id: "dates", label: jobDates(tour) || "Dates not recorded" },
              ].filter(({ label }) => label)}
              title={tour.clientName}
            />
            <FeedbackViews
              onChangeView={onChangeView}
              options={TOUR_VIEWS}
              panels={{
                managers: <TeamNotes job={tour} />,
                report: <StructuredPostTourReport workspace={report} />,
                travellers: <TravelerFeedbackPanel job={tour} jobCardId={tour.jobCardId} />,
              }}
              view={view}
            />
          </RecordBody>
        </>
      )}
    </RecordGate>
  );
}

/** What came in last, whatever the tour. The internal report has no such list. */
export function LatestFeedbackRecord({ onChangeView, view }: ViewProps) {
  return (
    <>
      <RecordHeader area={AREA} code="Latest" noun="latest feedback" />
      <RecordBody>
        <RecordTitle title="Latest feedback" />
        <FeedbackViews
          onChangeView={onChangeView}
          options={LATEST_VIEWS}
          panels={{
            managers: <TeamNotes job={null} />,
            travellers: <TravelerFeedbackPanel job={null} />,
          }}
          view={view === "managers" ? "managers" : "travellers"}
        />
      </RecordBody>
    </>
  );
}
