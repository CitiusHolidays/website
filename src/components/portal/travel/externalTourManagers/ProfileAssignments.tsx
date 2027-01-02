"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";
import { useFieldMessage } from "@/components/portal/formChecksContext";
import { useSaveAgain } from "@/components/portal/operations/panels/useSaveAgain";
import { FieldMessage, PortalForm } from "@/components/portal/PortalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { RecordSection } from "@/components/portal/record/RecordSection";
import { SavingFields } from "@/components/portal/SavingFields";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { Button } from "@/components/ui/application-button";
import { inputVariants } from "@/components/ui/application-field-variants";
import { formatDisplayDate } from "@/lib/formatDate";
import { propertiesWhen } from "@/lib/runtimeValues";
import { MoreRows } from "../TravelWorkspaceUi";
import { travelError } from "../travelPresentation";
import type { Profile } from "./profileTypes";

const SELECT_CLASS = `${inputVariants({ surface: "staff" })} portal-field`;

/** The browser's own list, which must be chosen from. */
function RequiredSelect({
  busy,
  children,
  help,
  label,
  onChange,
  value,
}: {
  busy: boolean;
  children: ReactNode;
  help?: string;
  label: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  value: string;
}) {
  const id = useId();
  const message = useFieldMessage(id);
  return (
    <div>
      <label className="mb-1.5 block font-medium text-brand-dark text-sm" htmlFor={id}>
        {label}
      </label>
      <select
        aria-describedby={
          [help && `${id}-help`, message && `${id}-message`].filter(Boolean).join(" ") || undefined
        }
        aria-invalid={message ? true : undefined}
        className={SELECT_CLASS}
        data-field-label={label}
        disabled={busy}
        id={id}
        onChange={onChange}
        required
        value={value}
      >
        {children}
      </select>
      <FieldMessage fieldId={id} id={`${id}-message`} />
      {help ? (
        <p
          className="mt-1.5 text-[length:var(--portal-meta-size)] text-brand-muted leading-5"
          id={`${id}-help`}
        >
          {help}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The Travel Batches ("travel in series") of the chosen Job Card. An external tour manager must be
 * assigned to one series when the Job Card has them, so the login sees only that group.
 */
function SeriesPicker({
  busy,
  jobCardId,
  onChange,
  value,
}: {
  busy: boolean;
  jobCardId: string;
  onChange: (event: React.ChangeEvent<HTMLSelectElement>) => void;
  value: string;
}) {
  const batches = usePaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    jobCardId ? { jobCardId } : "skip",
    { initialNumItems: 50 }
  );
  if (!(jobCardId && batches.results.length)) {
    return null;
  }
  return (
    <RequiredSelect
      busy={busy}
      help="With app access they see only this series' travellers."
      label="Travel in series"
      onChange={onChange}
      value={value}
    >
      <option value="">Choose the series they lead</option>
      {batches.results.map((batch) => (
        <option key={batch.id} value={batch.id}>
          {batch.batchReference || batch.batchCode}
          {batch.travelStartDate ? ` · ${formatDisplayDate(batch.travelStartDate)}` : ""}
        </option>
      ))}
    </RequiredSelect>
  );
}

function AssignmentForm({ profile }: { profile: Profile }) {
  const jobs = usePaginatedQuery(api.crm.postTourFeedback.listJobs, {}, { initialNumItems: 30 });
  const [jobCardId, setJob] = useState("");
  const [travelBatchId, setBatch] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const create = useDueSoonMutation(api.crm.ops.createTourManager);
  useReportUnsavedChanges(jobCardId !== "");
  const choose = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setJob(event.target.value);
    setBatch("");
  };
  const chooseBatch = (event: React.ChangeEvent<HTMLSelectElement>) => setBatch(event.target.value);
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await create({
        externalProfileId: profile.id,
        jobCardId,
        name: profile.name,
        travelBatchId: travelBatchId || undefined,
      });
      setJob("");
      setBatch("");
      setStatus("Assignment added.");
    } catch (failure) {
      setError(travelError(failure, "The assignment could not be added. Try again."));
    }
    setBusy(false);
  };
  return (
    <PortalForm
      className="mt-4 border-brand-border border-t pt-5"
      onSubmit={save}
      saving="heldInside"
    >
      <SavingFields className="min-w-0 space-y-3" saving={busy}>
        <RequiredSelect
          busy={busy}
          label="Assign to a Job Card"
          onChange={choose}
          value={jobCardId}
        >
          <option value="">Choose a Job Card</option>
          {jobs.results.map((job) => (
            <option key={job.jobCardId} value={job.jobCardId}>
              {job.jobCode} · {job.destination}
            </option>
          ))}
        </RequiredSelect>
        <div className="-mt-1 empty:hidden">
          <MoreRows noun={["Job Card", "Job Cards"]} page={jobs} />
        </div>
        <SeriesPicker
          busy={busy}
          jobCardId={jobCardId}
          onChange={chooseBatch}
          value={travelBatchId}
        />
        <div className="pt-1">
          <Button disabled={busy} loading={busy} type="submit" variant="small">
            Add assignment
          </Button>
        </div>
        <p aria-live="polite" className="text-brand-muted text-sm empty:hidden" role="status">
          {status}
        </p>
        {error ? (
          <p className="text-portal-danger text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </SavingFields>
    </PortalForm>
  );
}

function ExistingAssignmentLink({ profile }: { profile: Profile }) {
  const rows = usePaginatedQuery(api.crm.ops.listTourManagers, {}, { initialNumItems: 30 });
  // The form offers only these, so only these are counted.
  const unlinked = rows.results.filter((row) => !(row.staffId || row.externalProfileId));
  const link = useSaveAgain(
    useDueSoonMutation(api.crm.ops.updateTourManager),
    ({ tourManagerId }) => tourManagerId
  );
  const [chosen, setChosen] = useState<(typeof unlinked)[number] | null>(null);
  const selected = chosen?.id ?? "";
  const [travelBatchId, setBatch] = useState("");
  // On a trip with groups an outside manager leads one of them, and older assignments name none.
  const needsGroup = chosen?.status === "Assigned" && !chosen.travelBatchId;
  // A colleague can link the chosen one meanwhile. It stays chosen, and Save tells who has it now.
  const offered =
    chosen && !unlinked.some((row) => row.id === chosen.id) ? [chosen, ...unlinked] : unlinked;
  useReportUnsavedChanges(selected !== "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const choose = (event: React.ChangeEvent<HTMLSelectElement>) => {
    setChosen(offered.find((row) => row.id === event.target.value) ?? null);
    setBatch("");
  };
  const chooseBatch = (event: React.ChangeEvent<HTMLSelectElement>) => setBatch(event.target.value);
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await link({
        externalProfileId: profile.id,
        tourManagerId: selected,
        ...propertiesWhen(needsGroup && travelBatchId, () => ({ travelBatchId })),
        // A row without a version is from a server that cannot compare these.
        ...propertiesWhen(chosen?.version !== undefined, () => ({
          seen: {
            externalProfileId: "",
            staffId: "",
            ...propertiesWhen(needsGroup && travelBatchId, () => ({ travelBatchId: "" })),
          },
        })),
      });
      setChosen(null);
      setBatch("");
      setStatus("Existing assignment linked.");
    } catch (cause) {
      setError(travelError(cause, "The assignment could not be linked. Try again."));
    }
    setBusy(false);
  };
  return (
    <details className="mt-5 border-brand-border border-t pt-2">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-citius-blue text-sm focus-visible:outline-2 focus-visible:outline-citius-blue">
        Link an existing assignment
      </summary>
      <PortalForm className="pt-3" onSubmit={save} saving="heldInside">
        <SavingFields className="min-w-0 space-y-3" saving={busy}>
          <p className="text-brand-muted text-sm">
            Choose a previous external assignment for this person. Its contact details will use this
            profile.
          </p>
          <RequiredSelect
            busy={busy}
            label="Unlinked assignment"
            onChange={choose}
            value={selected}
          >
            <option value="">Choose an assignment</option>
            {offered.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} · {row.jobCode || "No Job Card"}
              </option>
            ))}
          </RequiredSelect>
          <div className="-mt-1 empty:hidden">
            <MoreRows
              noun={["unlinked assignment", "unlinked assignments"]}
              page={{ ...rows, results: unlinked }}
            />
          </div>
          <SeriesPicker
            busy={busy}
            jobCardId={needsGroup ? (chosen.jobCardId ?? "") : ""}
            onChange={chooseBatch}
            value={travelBatchId}
          />
          <div className="pt-1">
            <Button disabled={busy} loading={busy} type="submit" variant="small">
              Link assignment
            </Button>
          </div>
          <p aria-live="polite" className="text-brand-muted text-sm empty:hidden" role="status">
            {status}
          </p>
          {error ? (
            <p className="text-portal-danger text-sm" role="alert">
              {error}
            </p>
          ) : null}
        </SavingFields>
      </PortalForm>
    </details>
  );
}

export function AssignmentHistory({ profile }: { profile: Profile }) {
  const rows = usePaginatedQuery(
    api.crm.externalTourManagerProfiles.listAssignments,
    { profileId: profile.id },
    { initialNumItems: 30 }
  );
  return (
    <RecordSection
      help="These are linked assignment records. A recorded assignment does not confirm a completed tour."
      title="JC-linked assignments"
    >
      {rows.status === "LoadingFirstPage" ? (
        <p className="text-brand-muted text-sm" role="status">
          Loading assignments...
        </p>
      ) : null}
      {rows.status !== "LoadingFirstPage" && !rows.results.length ? (
        <p className="text-brand-muted text-sm">No linked assignments visible to you.</p>
      ) : null}
      <ul className="divide-y divide-brand-border">
        {rows.results.map((row) => (
          <li className="py-2.5" key={row.id}>
            <Link
              className="inline-flex pointer-coarse:min-h-11 items-center font-medium text-citius-blue text-sm hover:underline"
              href={`/portal/job-cards/${row.jobCardId}`}
              prefetch={false}
            >
              {row.jobCode} · {row.destination}
            </Link>
            <p className="text-brand-muted text-sm">
              {row.clientName} · {row.status}
              {row.travelBatchLabel ? ` · ${row.travelBatchLabel}` : ""}
            </p>
            {row.travelStartDate ? (
              <p className="mt-1 text-[length:var(--portal-meta-size)] text-brand-muted">
                {formatDisplayDate(row.travelStartDate)}
                {row.travelEndDate ? ` to ${formatDisplayDate(row.travelEndDate)}` : ""}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <MoreRows noun={["assignment", "assignments"]} page={rows} />
      {profile.canManage && profile.active ? <AssignmentForm profile={profile} /> : null}
      {profile.canManage ? <ExistingAssignmentLink profile={profile} /> : null}
    </RecordSection>
  );
}
