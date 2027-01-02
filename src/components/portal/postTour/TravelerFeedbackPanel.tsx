"use client";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { indiaCalendarDate } from "@convex/crm/referenceTimePolicy";
import {
  TRAVELER_FEEDBACK_CATEGORIES,
  type travelerFeedbackResponseValidator,
} from "@convex/lib/travelerFeedbackValidators";
import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import type { Infer } from "convex/values";
import { useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { formatDisplayDate } from "@/lib/formatDate";
import { MoreRows } from "../travel/TravelWorkspaceUi";
import { travelError } from "../travel/travelPresentation";
import { useActiveOperationReferenceNow } from "../workspace/usePortalReferenceClock";
import { type FeedbackJob, FeedbackPhotoPreview } from "./PostTourFeedbackView";

type ResponseEntry = Infer<typeof travelerFeedbackResponseValidator>;
const EXPIRY_OPTIONS = [7, 14, 30].map((days) => ({ label: `${days} days`, value: String(days) }));

type FeedbackRequest = FunctionReturnType<
  typeof api.crm.travelerFeedback.listRequests
>["page"][number];

function RequestRow({ request, referenceNow }: { request: FeedbackRequest; referenceNow: number }) {
  const revoke = useMutation(api.crm.travelerFeedback.revokeRequest);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ask = () => setConfirm(true);
  const keep = () => setConfirm(false);
  const remove = async () => {
    setBusy(true);
    setError("");
    try {
      await revoke({ requestId: request.id });
      setConfirm(false);
    } catch (failure) {
      setError(travelError(failure, "The link could not be revoked. Try again."));
    }
    setBusy(false);
  };
  const active = !request.revokedAt && request.expiresAt > referenceNow;
  let state = "Expired";
  if (request.revokedAt) {
    state = "Revoked";
  } else if (active && request.responseCount >= request.responseLimit) {
    state = "Full. Create another link for more answers";
  } else if (active) {
    state = `Open until ${formatDisplayDate(indiaCalendarDate(request.expiresAt))}`;
  }
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="break-words font-medium text-brand-dark text-sm">{request.publicTripLabel}</p>
        <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
          {state} · {request.responseCount} responses
        </p>
      </div>
      {active ? (
        <div className="flex flex-wrap items-center gap-2">
          {confirm ? (
            <>
              <span className="text-sm">Close this link to new responses?</span>
              <Button disabled={busy} onClick={remove} type="button" variant="danger">
                Revoke link
              </Button>
              <Button disabled={busy} onClick={keep} type="button" variant="outline">
                Keep open
              </Button>
            </>
          ) : (
            <Button onClick={ask} type="button" variant="small">
              Revoke link
            </Button>
          )}
        </div>
      ) : null}
      {error ? (
        <p className="w-full text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

function RequestComposer({ job }: { job: FeedbackJob }) {
  const referenceNow = useActiveOperationReferenceNow(true);
  const create = useAction(api.crm.travelerFeedbackActions.createRequest);
  const requests = usePaginatedQuery(
    api.crm.travelerFeedback.listRequests,
    { jobCardId: job.jobCardId },
    { initialNumItems: 30 }
  );
  const [opened, setOpened] = useState(job.destination || "Your Citius tour");
  const [label, setLabel] = useState(opened);
  const [days, setDays] = useState(14);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  useReportUnsavedChanges(label !== opened);
  const changeDays = (value: string) => setDays(Number(value));
  const make = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await create({
        expiresInDays: days,
        jobCardId: job.jobCardId,
        publicTripLabel: label,
      });
      setLink(`${window.location.origin}/tour-feedback#${result.token}`);
      setOpened(label);
      setStatus("Link created. Copy it to share with your travellers.");
    } catch (failure) {
      setError(travelError(failure, "The feedback link could not be created. Try again."));
    }
    setBusy(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setStatus("Link copied.");
    } catch {
      setStatus("Select the link and copy it to share.");
    }
  };
  return (
    <section aria-labelledby="ask-travellers" className="max-w-3xl">
      <h3 className="font-heading font-semibold text-base text-brand-dark" id="ask-travellers">
        Ask travellers for feedback
      </h3>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        Create a link for this tour. Anyone with it can submit feedback until it expires, it is
        full, or you revoke it.
      </p>
      <PortalForm className="mt-4" onSubmit={make} saving="heldInside">
        <SavingFields
          className="grid min-w-0 gap-4 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-end"
          saving={busy}
        >
          <Input
            id={undefined}
            label="Trip name travellers will see"
            maxLength={120}
            onChange={setLabel}
            placeholder={undefined}
            required
            value={label}
          />
          <Select
            label="Link stays open for"
            onChange={changeDays}
            options={EXPIRY_OPTIONS}
            value={String(days)}
          />
          <Button
            className="justify-self-start max-sm:w-full"
            disabled={busy}
            loading={busy}
            type="submit"
            variant="primary"
          >
            Create feedback link
          </Button>
        </SavingFields>
        {error ? (
          <p className="mt-3 text-portal-danger text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </PortalForm>
      {link ? (
        <div className="mt-4 grid gap-x-4 gap-y-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <Input
            id={undefined}
            label="Traveller feedback link"
            onChange={setLink}
            placeholder={undefined}
            readOnly
            value={link}
          />
          <Button onClick={copy} type="button" variant="outline">
            Copy link
          </Button>
          <p className="text-[length:var(--portal-meta-size)] text-brand-muted sm:col-span-2">
            Copy this link before you close this tour. It is not shown again. You can revoke it
            below.
          </p>
        </div>
      ) : null}
      <p
        aria-live="polite"
        className={status ? "mt-3 text-portal-success text-sm" : ""}
        role="status"
      >
        {status}
      </p>
      <details className="mt-4 border-brand-border border-t">
        <summary className="min-h-11 cursor-pointer content-center font-medium text-brand-dark text-sm">
          Feedback links
        </summary>
        <ul className="divide-y divide-brand-border">
          {requests.results.map((request) => (
            <RequestRow key={request.id} referenceNow={referenceNow} request={request} />
          ))}
        </ul>
        {requests.status !== "LoadingFirstPage" && !requests.results.length ? (
          <p className="pb-3 text-brand-muted text-sm">No feedback links created yet.</p>
        ) : null}
        <MoreRows noun={["feedback link", "feedback links"]} page={requests} />
      </details>
    </section>
  );
}

/** The app always sends a name; without one, it was taken off. A link's form may be left unsigned. */
function respondent(entry: ResponseEntry) {
  return entry.respondentName || (entry.source === "app" ? "Name removed" : "Traveller");
}

const sentFrom = (entry: ResponseEntry) =>
  entry.source === "app" ? "From the app" : "From a feedback link";

function TravelerResponseCard({
  entry,
  withTour,
}: {
  entry: ResponseEntry;
  /** Says which tour it is about, where answers of several stand together. */
  withTour: boolean;
}) {
  const { clientName, destination, jobCode } = entry.job;
  return (
    <article className="space-y-4 border-brand-border border-t py-6">
      <header className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h4 className="break-words font-semibold text-brand-dark text-sm">{respondent(entry)}</h4>
          <p className="mt-0.5 break-words text-[length:var(--portal-meta-size)] text-brand-muted">
            {[sentFrom(entry), ...(withTour ? [jobCode, clientName, destination] : [])]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <time
          className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums"
          dateTime={new Date(entry.createdAt).toISOString()}
        >
          {formatDisplayDate(entry.createdAt)}
        </time>
      </header>
      {TRAVELER_FEEDBACK_CATEGORIES.map((category) =>
        entry.comments[category.value] ? (
          <section key={category.value}>
            <h5 className="text-[length:var(--portal-meta-size)] text-brand-muted">
              {category.label}
            </h5>
            <p className="mt-0.5 max-w-prose whitespace-pre-wrap break-words text-brand-dark text-sm leading-6">
              {entry.comments[category.value]}
            </p>
          </section>
        ) : null
      )}
      {entry.photos.length ? (
        <div className="@container">
          <ul className="grid @md:grid-cols-2 gap-3">
            {entry.photos.map((photo) => (
              <li className="min-w-0" key={photo.id}>
                <FeedbackPhotoPreview
                  basePath="/api/portal/files/traveler-feedback"
                  category={
                    TRAVELER_FEEDBACK_CATEGORIES.find(
                      (category) => category.value === photo.category
                    )?.label || "Tour photo"
                  }
                  photo={photo}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

export function TravelerFeedbackPanel({
  job,
  jobCardId,
}: {
  job: FeedbackJob | null;
  jobCardId?: Id<"jobCards">;
}) {
  const access = useQuery(
    api.crm.travelerFeedback.getRequestAccess,
    jobCardId ? { jobCardId } : "skip"
  );
  const responses = usePaginatedQuery(
    api.crm.travelerFeedback.listResponses,
    jobCardId ? { jobCardId } : {},
    { initialNumItems: 30 }
  );
  return (
    <div className="grid gap-10">
      {access?.canManage && job ? <RequestComposer job={job} key={job.jobCardId} /> : null}
      <section aria-label="Traveller responses" className="min-w-0 max-w-3xl">
        <h3 className="mb-3 font-heading font-semibold text-base text-brand-dark">
          {job ? "Traveller responses for this tour" : "Latest traveller responses"}
        </h3>
        {responses.status === "LoadingFirstPage" ? (
          <p className="text-brand-muted text-sm" role="status">
            Loading responses...
          </p>
        ) : null}
        {responses.status !== "LoadingFirstPage" && !responses.results.length ? (
          <p className="text-brand-muted text-sm">
            {job
              ? "No traveller responses for this tour yet."
              : "No traveller responses yet. Open a Job Card in the list to create a feedback link."}
          </p>
        ) : null}
        {responses.results.map((entry) => (
          <TravelerResponseCard entry={entry} key={entry.id} withTour={!job} />
        ))}
        <MoreRows noun={["response", "responses"]} page={responses} />
      </section>
    </div>
  );
}
