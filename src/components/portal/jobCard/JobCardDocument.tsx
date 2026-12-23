// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useConvexAuth } from "convex/react";
import dynamic from "next/dynamic";
import { type MouseEvent, useRef, useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { PortalTabs } from "@/components/portal/PortalTabs";
import {
  RecordHeader,
  RecordPageHead,
  RecordTitle,
} from "@/components/portal/record/RecordDocument";
import {
  jobCardHref,
  travellerAppHref,
} from "@/components/portal/travellerApp/travellerAppAddress";
import {
  goToTravellerApp,
  useTravellerAppAddress,
} from "@/components/portal/travellerApp/useTravellerAppAddress";
import { StatusBadge } from "@/components/portal/workspace/portalWorkspaceListUi";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import { buildJobCardCommandCenter } from "@/lib/portal/jobCardCommandCenter";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { JobCardAppPilot } from "./JobCardAppPilot";
import { JobCardDocuments } from "./JobCardDocuments";
import { JobCardFeedbackLinks } from "./JobCardFeedbackLinks";
import { JobCardFieldUpdates } from "./JobCardFieldUpdates";
import type { JobCardFormRequest } from "./JobCardForms";
import { JobCardNeeds } from "./JobCardNeeds";
import { JobCardPageLoading } from "./JobCardPageLoading";
import { JobCardPassportViews } from "./JobCardPassportViews";
import JobCardReadinessMap from "./JobCardReadinessMap";
import { JobCardSection } from "./JobCardSection";
import { JobCardSectionNav } from "./JobCardSectionNav";
import JobCardTaskBoard from "./JobCardTaskBoard";
import {
  canOpenTravellerApp,
  canReadCustomerInvites,
  JOB_CARDS_HREF,
  type JobCardAccess,
  type JobCardPayload,
  jobCardChips,
  jobCardClient,
  jobCardCountLists,
  jobCardFormLinks,
  readsAsTourManager,
  teamFacts,
  tripFacts,
} from "./jobCardPageModel";
import { goBackToList } from "./returnToJobCards";
import { useJobCardActions } from "./useJobCardActions";

const JobCardForms = dynamic(() => import("./JobCardForms"), { ssr: false });
/** Only for people without the Traveller app tab, so the others do not load it. */
const JobCardCustomerInvites = dynamic(
  () => import("./JobCardCustomerInvites").then((module) => module.JobCardCustomerInvites),
  { ssr: false }
);
/** Loads with the tab, so the Job Card itself carries none of it. */
const TravellerApp = dynamic(() => import("@/components/portal/travellerApp/TravellerApp"), {
  ssr: false,
});

const TABS = [
  { id: "card", label: "Job Card" },
  { id: "app", label: "Traveller app" },
];

/** The live access, as the Job Cards list reads it, and the server's until that arrives. */
function useJobCardAccess() {
  const { isAuthenticated } = useConvexAuth();
  const serverAccess = usePortalServerAccess();
  return useQuery(api.crm.staff.getMyPortalAccess, isAuthenticated ? {} : "skip") ?? serverAccess;
}

function handleAreaClick(event: MouseEvent) {
  const plain = !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);
  if (plain && goBackToList()) {
    event.preventDefault();
  }
}

export interface JobCardPageBodyProps {
  deleting: boolean;
  jobCardId: string;
  onDelete: (command: () => Promise<void>) => Promise<void>;
  payload: JobCardPayload | undefined;
}

export default function JobCardPageBody({ deleting, payload, ...page }: JobCardPageBodyProps) {
  if (!payload) {
    return <JobCardPageLoading message={deleting ? "Deleting this Job Card…" : undefined} />;
  }
  return <JobCardDocument {...page} payload={payload} />;
}

function JobCardDocument({
  jobCardId,
  onDelete,
  payload,
}: {
  jobCardId: string;
  onDelete: (command: () => Promise<void>) => Promise<void>;
  payload: JobCardPayload;
}) {
  const access = useJobCardAccess();
  const today = useActiveLocalReferenceDate(true);
  const [form, setForm] = useState<JobCardFormRequest | null>(null);
  const appOpen = canOpenTravellerApp(access, payload.wholeTrip);
  const { jobCard: job } = payload;
  const { edit, main, menu } = useJobCardActions({
    access,
    formLinks: jobCardFormLinks(payload),
    job,
    onDelete,
    openForm: (type, initial) => setForm({ initial, type }),
  });
  const { full, leavesPart, part, sideBySide, tab } = useTravellerAppAddress(jobCardId, appOpen);
  const onePart = part !== null && (full || !sideBySide);
  const card = (
    <JobCardSections
      access={access}
      appOpen={appOpen}
      jobCardId={jobCardId}
      onEditTrip={edit?.onSelect}
      payload={payload}
      today={today}
    />
  );

  return (
    <div className="@container">
      <h1 className="sr-only">Job Card {job.jobCode}</h1>
      {onePart ? null : (
        <>
          <RecordPageHead>
            <RecordHeader
              actions={menu}
              area="Job Cards"
              areaHref={JOB_CARDS_HREF}
              code={job.jobCode}
              edited={
                readsAsTourManager(access)
                  ? undefined
                  : `Edited ${formatDisplayDate(job.lastEditedAt || job.updatedAt)}`
              }
              main={main}
              noun="Job Card"
              onAreaClick={handleAreaClick}
              state={<StatusBadge domain="jobCard" status={job.status} />}
            />
          </RecordPageHead>
          <div className="@4xl:pt-7 pt-6">
            <RecordTitle chips={jobCardChips(payload, today)} title={jobCardClient(payload)} />
          </div>
        </>
      )}
      {appOpen ? (
        <PortalTabs
          ariaLabel={`Views of ${job.jobCode}`}
          barHidden={onePart}
          className={onePart ? "" : "mt-4"}
          items={TABS}
          look="line"
          onValueChange={(next) =>
            goToTravellerApp(next === "app" ? travellerAppHref(jobCardId) : jobCardHref(jobCardId))
          }
          panelClassName=""
          selectionMode="manual"
          value={tab}
        >
          {tab === "app" ? (
            <TravellerApp
              full={full}
              jobCardId={jobCardId}
              jobCode={job.jobCode}
              jobName={jobCardClient(payload)}
              leavesPart={leavesPart}
              part={part}
              sideBySide={sideBySide}
            />
          ) : (
            card
          )}
        </PortalTabs>
      ) : (
        card
      )}
      {form ? <JobCardForms job={job} request={form} /> : null}
    </div>
  );
}

/** The Job Card itself: what the trip still needs, then its record, section by section. */
function JobCardSections({
  access,
  appOpen,
  jobCardId,
  onEditTrip,
  payload,
  today,
}: {
  access: JobCardAccess;
  /** Invites and feedback are parts of the Traveller app for everyone who has its tab. */
  appOpen: boolean;
  jobCardId: string;
  onEditTrip?: () => void;
  payload: JobCardPayload;
  today: string;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [tasksOpen, setTasksOpen] = useState(false);
  const { jobCard: job } = payload;
  const model = buildJobCardCommandCenter(payload);
  const lists = jobCardCountLists(jobCardId, access);
  const closed = job.status === "Closed";
  const inviteHere = !appOpen && canReadCustomerInvites(access);
  const showTasks = () => {
    setTasksOpen(true);
    document.getElementById("job-card-tasks")?.scrollIntoView();
  };
  return (
    <div className="@4xl:grid @4xl:grid-cols-[minmax(0,1fr)_11.5rem] gap-14">
      <div className="@4xl:order-2 @4xl:block contents @4xl:pt-7">
        <JobCardSectionNav rootRef={bodyRef} />
      </div>
      <div className="@container max-w-4xl pt-6" ref={bodyRef}>
        <JobCardNeeds job={job} lists={lists} model={model} onShowTasks={showTasks} today={today} />
        <JobCardReadinessMap lists={lists} sections={model.readinessSections} />
        <JobCardTaskBoard
          onToggle={() => setTasksOpen((open) => !open)}
          open={tasksOpen}
          settled={closed}
          tasks={payload.checklistTasks}
          today={today}
        />
        <JobCardSection
          action={
            onEditTrip ? (
              <Button
                aria-label="Edit trip"
                className="portal-quiet-btn"
                onClick={onEditTrip}
                type="button"
              >
                Edit
              </Button>
            ) : null
          }
          facts={tripFacts(payload)}
          id="trip"
          title="Trip"
        />
        <JobCardSection facts={teamFacts(job, access)} id="team" title="Team" />
        <JobCardDocuments files={payload.commercialFiles} />
        <JobCardAppPilot jobCardId={jobCardId} />
        {inviteHere ? <JobCardCustomerInvites jobCardId={jobCardId} /> : null}
        <JobCardFieldUpdates jobCardId={jobCardId} />
        <JobCardPassportViews jobCardId={jobCardId} />
        {appOpen ? null : (
          <JobCardSection id="feedback" title="Post-tour feedback">
            <JobCardFeedbackLinks jobCardId={jobCardId} />
          </JobCardSection>
        )}
      </div>
    </div>
  );
}
