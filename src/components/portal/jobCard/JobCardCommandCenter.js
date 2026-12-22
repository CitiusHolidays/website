"use client";

import { api } from "@convex/_generated/api";
import { ChevronDown, FileText, Paperclip } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { formatDisplayDate } from "@/lib/formatDate";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { buildJobCardCommandCenter } from "@/lib/portal/jobCardCommandCenter";
import { isExternalTourManager } from "@/lib/portal/permissions";
import { displayPortalTerm } from "@/lib/portal/productTerminology";
import { useTrackedQuery as useQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { JobCardAppPilot } from "./JobCardAppPilot";
import { JobCardCustomerInvites } from "./JobCardCustomerInvites";
import { JobCardFeedbackMenu } from "./JobCardFeedbackMenu";
import { JobCardFieldUpdates } from "./JobCardFieldUpdates";
import { JobCardPassportViews } from "./JobCardPassportViews";
import JobCardReadinessMap from "./JobCardReadinessMap";
import JobCardTaskBoard from "./JobCardTaskBoard";

function formatFileSize(bytes) {
  if (!bytes) {
    return "0 B";
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTravelDates(startDate, endDate) {
  if (!startDate) {
    return "Dates pending";
  }
  const start = formatDisplayDate(startDate);
  if (!endDate || endDate === startDate) {
    return start;
  }
  return `${start} – ${formatDisplayDate(endDate)}`;
}

function formatQueryContext(query) {
  if (!query) {
    return "Not linked";
  }
  const contracting =
    query.contractingStatus && query.contractingStatus !== query.salesStatus
      ? ` · Contracting ${query.contractingStatus}`
      : "";
  return `${query.queryCode} · Sales ${displayPortalTerm(query.salesStatus)}${contracting}`;
}

function ContextField({ label, value }) {
  return (
    <div>
      <dt className="font-sans font-semibold text-[11px] text-brand-muted uppercase tracking-[0.08em]">
        {label}
      </dt>
      <dd className="mt-1 font-sans text-brand-dark text-sm">{value || "—"}</dd>
    </div>
  );
}

function JobCardTourContext({ commercialFiles, job, query, proposal }) {
  const clientName = job.clientName || query?.clientName || proposal?.clientName || "—";
  const destination = job.destination || query?.destination || "Destination pending";
  const hasDocuments = commercialFiles.length > 0;

  return (
    <section className="border-brand-border border-b py-5">
      <h2 className="font-heading text-base text-brand-dark">Tour context</h2>
      <dl className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <ContextField label="Job Card" value={job.jobCode} />
        <ContextField label="Client" value={clientName} />
        <ContextField label="Destination" value={destination} />
        <ContextField
          label="Travel dates"
          value={formatTravelDates(job.travelStartDate, job.travelEndDate)}
        />
        <ContextField
          label="Pax"
          value={
            job.confirmedPax === null
              ? "—"
              : `${job.confirmedPax}${job.roomCount ? ` · ${job.roomCount} rooms` : ""}`
          }
        />
        <ContextField label="Query" value={formatQueryContext(query)} />
        <ContextField
          label="Proposal"
          value={proposal ? `${proposal.proposalCode} · ${proposal.status}` : "Not linked"}
        />
      </dl>
      {proposal?.itinerarySummary ? (
        <div className="mt-4 border-brand-border border-t pt-3">
          <p className="font-sans font-semibold text-[11px] text-brand-muted uppercase tracking-[0.08em]">
            Itinerary summary
          </p>
          <p className="mt-1 whitespace-pre-wrap font-sans text-brand-dark text-sm">
            {proposal.itinerarySummary}
          </p>
        </div>
      ) : null}
      {hasDocuments ? (
        <div className="mt-4 border-brand-border border-t pt-3">
          <p className="font-sans font-semibold text-[11px] text-brand-muted uppercase tracking-[0.08em]">
            Documents
          </p>
          <ul className="mt-2 space-y-2">
            {commercialFiles.map((file) => {
              const route =
                file.fileKind === "proposalDoc"
                  ? `/api/portal/files/proposal-finalized/${encodeURIComponent(file.sourceId)}`
                  : `/api/portal/files/${file.sourceType}/${encodeURIComponent(file.attachmentId)}`;
              return (
                <li key={`${file.sourceType}:${file.attachmentId}`}>
                  <a
                    className="inline-flex max-w-full items-center gap-1.5 font-medium font-sans text-citius-blue text-sm hover:underline"
                    href={route}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {file.fileKind === "proposalDoc" ? (
                      <FileText className="shrink-0" size={14} />
                    ) : (
                      <Paperclip className="shrink-0" size={14} />
                    )}
                    <span className="truncate">{file.fileName}</span>
                    <span className="shrink-0 font-normal text-brand-muted text-xs">
                      · {formatFileSize(file.fileSize)}
                    </span>
                  </a>
                  <span className="ml-5 block text-[11px] text-brand-muted">
                    {file.sourceLabel}
                    {file.fileKind === "proposalDoc" ? " · Proposal document" : ""}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

/**
 * Whether the server answers this person's read of the customer app invites. It refuses everyone
 * else outright, and an unanswered refusal would replace the whole page with an error.
 */
function canReadCustomerInvites(access) {
  return (
    !isExternalTourManager(access) && Boolean(access?.permissions?.includes(P.VIEW_TRAVELLERS))
  );
}

export default function JobCardCommandCenter({ jobCardId }) {
  const access = usePortalServerAccess();
  const payload = useQuery(api.crm.jobCards.getCommandCenter, { jobCardId });
  const [tasksOpen, setTasksOpen] = useState(false);
  const toggleTasks = () => setTasksOpen((open) => !open);
  if (payload === undefined) {
    return <div className="h-64 animate-pulse rounded-lg bg-brand-light" />;
  }
  const model = buildJobCardCommandCenter(payload);
  const job = payload.jobCard;
  const tasks = payload.checklistTasks ?? [];
  const completedCount = tasks.filter((task) => task.completed).length;

  return (
    <div className="space-y-4">
      <section className="border-brand-border border-b pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <Link className="font-sans text-citius-blue text-xs" href="/portal/job-cards">
              Back to Job Cards
            </Link>
            <h1 className="portal-page-title mt-2 font-heading font-semibold text-brand-dark">
              {job.jobCode}
            </h1>
            <p className="font-sans text-brand-muted text-sm">
              {job.clientName} · {job.destination || "Destination pending"}
              {job.travelStartDate
                ? ` · ${formatDisplayDate(job.travelStartDate)}${job.travelEndDate ? ` – ${formatDisplayDate(job.travelEndDate)}` : ""}`
                : ""}
            </p>
          </div>
          <div className="text-right font-sans text-brand-muted text-xs">
            <div>{job.status}</div>
            <div className="mt-1">Contracting: {job.contractingOwnerName || "Unassigned"}</div>
          </div>
        </div>
      </section>
      <JobCardTourContext
        commercialFiles={payload.commercialFiles ?? []}
        job={job}
        proposal={payload.proposal}
        query={payload.query}
      />
      <section className="rounded-lg border border-brand-border bg-white p-4">
        <h2 className="font-heading text-base text-brand-dark">Post-tour feedback</h2>
        <p className="mt-1 text-brand-muted text-sm">
          Open the internal tour report, earlier team notes or separate traveller feedback for this
          Job Card.
        </p>
        <div className="mt-3">
          <JobCardFeedbackMenu jobCardId={String(jobCardId)} jobCode={job.jobCode} />
        </div>
      </section>
      <JobCardAppPilot jobCardId={String(jobCardId)} />
      {canReadCustomerInvites(access) ? (
        <JobCardCustomerInvites jobCardId={String(jobCardId)} />
      ) : null}
      <JobCardFieldUpdates jobCardId={String(jobCardId)} />
      <JobCardPassportViews jobCardId={String(jobCardId)} />
      <JobCardReadinessMap sections={model.readinessSections} />
      <div className="grid items-start gap-4 lg:grid-cols-[1.4fr_0.8fr]">
        <section className="rounded-lg border border-brand-border bg-white">
          <button
            aria-expanded={tasksOpen}
            className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left"
            onClick={toggleTasks}
            type="button"
          >
            <div>
              <h2 className="font-heading text-base text-brand-dark">Checklist tasks</h2>
              <p className="font-sans text-brand-muted text-xs">
                {completedCount} / {tasks.length} complete
              </p>
            </div>
            <ChevronDown
              className={`shrink-0 text-brand-muted transition-transform duration-150 ease-[var(--portal-ease-out)] ${tasksOpen ? "rotate-180" : ""}`}
              size={18}
            />
          </button>
          {tasksOpen ? (
            <div className="border-brand-border border-t px-4 py-3">
              <JobCardTaskBoard tasks={tasks} />
            </div>
          ) : null}
        </section>
        <aside className="space-y-4">
          <div className="rounded-lg border border-brand-border bg-white p-4">
            <h2 className="font-heading text-base text-brand-dark">Blockers</h2>
            <ul className="mt-3 space-y-2">
              {model.blockers.length === 0 ? (
                <li className="font-sans text-brand-muted text-sm">No readiness blockers.</li>
              ) : (
                model.blockers.map((blocker) => (
                  <li className="font-sans text-brand-muted text-sm" key={blocker.key}>
                    {blocker.label}
                  </li>
                ))
              )}
            </ul>
          </div>
          <div className="rounded-lg border border-brand-border bg-white p-4">
            <h2 className="font-heading text-base text-brand-dark">Next actions</h2>
            <ul className="mt-3 space-y-2">
              {model.nextActions.slice(0, 8).map((action) => (
                <li className="font-sans text-brand-muted text-sm" key={action.id}>
                  {action.label}
                  {action.dueDate ? ` · ${action.dueDate}` : ""}
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>
    </div>
  );
}
