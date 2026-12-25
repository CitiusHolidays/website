"use client";

import { api } from "@convex/_generated/api";
import { useMutation, usePaginatedQuery } from "convex/react";
import { useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useReportRecordBusy } from "@/components/portal/record/recordDrawerContext";
import { Button } from "@/components/ui/application-button";
import {
  allTogether,
  ChangedMeanwhileError,
  changedFields,
  sendChange,
  startFromSaved,
} from "@/lib/portal/recordChanges";
import { propertiesWhen } from "@/lib/runtimeValues";
import { MoreRows } from "../TravelWorkspaceUi";
import { travelError } from "../travelPresentation";
import { HIDDEN_JOB_CARD, NO_JOB_CARD, type Trip } from "./trips";

interface TripDraft {
  destination: string;
  endDate: string;
  jobCardId: string;
  staffId: string;
  startDate: string;
}
const emptyTrip: TripDraft = {
  destination: "",
  endDate: "",
  jobCardId: "",
  staffId: "",
  startDate: "",
};
const TRAVEL_DATES = allTogether("startDate", "endDate");
type ChangeDraft = (field: string, value: string) => void;

function tripDraft(trip: Trip | null): TripDraft {
  return trip
    ? {
        destination: trip.destination,
        endDate: trip.endDate,
        jobCardId: trip.jobCardId ?? "",
        staffId: trip.staffId,
        startDate: trip.startDate,
      }
    : emptyTrip;
}

function PersonField({ onChange, value }: { onChange: ChangeDraft; value: string }) {
  const people = usePaginatedQuery(api.crm.staffTravel.listPeople, {}, { initialNumItems: 30 });
  return (
    <div>
      <Select
        formField="staffId"
        label="Person"
        onChange={onChange}
        options={[
          { label: "Myself", value: "" },
          ...people.results.map((person) => ({ label: person.name, value: person.id })),
        ]}
        value={value}
      />
      <MoreRows
        label="Load more people"
        loaded={people.results.length}
        loadMore={people.loadMore}
        noun={["person", "people"]}
        status={people.status}
      />
    </div>
  );
}

function JobCardField({
  onChange,
  trip,
  value,
}: {
  onChange: ChangeDraft;
  trip: Trip | null;
  value: string;
}) {
  const jobs = usePaginatedQuery(api.crm.staffTravel.listJobOptions, {}, { initialNumItems: 30 });
  const linkedJob =
    trip?.jobCardId && !jobs.results.some((job) => job.jobCardId === trip.jobCardId)
      ? [{ label: trip.jobCode, value: trip.jobCardId }]
      : [];
  return (
    <div>
      <Select
        formField="jobCardId"
        label="Job Card, optional"
        onChange={onChange}
        options={[
          { label: trip?.jobCardHidden ? HIDDEN_JOB_CARD : NO_JOB_CARD, value: "" },
          ...linkedJob,
          ...jobs.results.map((job) => ({
            label: `${job.jobCode} · ${job.destination}`,
            value: job.jobCardId,
          })),
        ]}
        value={value}
      />
      <MoreRows
        label="Load more Job Cards"
        loaded={jobs.results.length}
        loadMore={jobs.loadMore}
        noun={["Job Card", "Job Cards"]}
        status={jobs.status}
      />
    </div>
  );
}

export function TripForm({
  canManageOthers,
  onCancel,
  onSaved,
  trip,
}: {
  canManageOthers: boolean;
  onCancel: () => void;
  /** `written` is false when there was nothing to save. */
  onSaved: (id: string, written: boolean) => void;
  trip: Trip | null;
}) {
  const [draft, setDraft] = useState(() => tripDraft(trip));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const create = useMutation(api.crm.staffTravel.create);
  const update = useMutation(api.crm.staffTravel.update);
  const [opened, setOpened] = useState(draft);
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(opened));
  useReportRecordBusy(busy);
  const change: ChangeDraft = (field, value) =>
    setDraft((current) => ({ ...current, [field]: value }));
  const datesReversed = Boolean(draft.endDate) && draft.endDate < draft.startDate;
  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A reversed range, or a typed date that is not a real one, is explained under its field.
    const invalid = event.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (invalid) {
      invalid.focus();
      return;
    }
    const { staffId, ...current } = draft;
    const edits = changedFields({
      current,
      opened: { ...opened, staffId: undefined },
      together: TRAVEL_DATES,
    });
    if (trip && !edits) {
      onSaved(trip.id, false);
      return;
    }
    setBusy(true);
    setError("");
    try {
      // A Job Card this person may not open is left out, so the trip keeps it.
      const keepsHidden = trip?.jobCardHidden && !draft.jobCardId;
      const fields = {
        destination: draft.destination,
        endDate: draft.endDate,
        ...propertiesWhen(!keepsHidden, () => ({ jobCardId: draft.jobCardId })),
        startDate: draft.startDate,
      };
      const result = trip
        ? await sendChange(() => update({ ...fields, seen: edits?.seen, travelId: trip.id }))
        : await create({
            ...fields,
            ...propertiesWhen(staffId, () => ({ staffId })),
          });
      onSaved(result.id, true);
    } catch (failure) {
      if (failure instanceof ChangedMeanwhileError) {
        const from = startFromSaved(draft, opened, failure.now);
        setDraft(from.draft);
        setOpened(from.opened);
      }
      setError(
        travelError(failure, "Travel could not be saved. Your details are still here. Try again.")
      );
    }
    setBusy(false);
  };
  return (
    <PortalForm className="@container" onSubmit={save}>
      <fieldset className="mt-5 grid min-w-0 gap-5" disabled={busy}>
        {canManageOthers && !trip ? <PersonField onChange={change} value={draft.staffId} /> : null}
        <Input
          formField="destination"
          id={undefined}
          label="Destination"
          maxLength={160}
          onChange={change}
          placeholder="City or region"
          required
          value={draft.destination}
        />
        <div className="grid @xs:grid-cols-2 gap-5">
          <Input
            formField="startDate"
            id={undefined}
            label="From"
            onChange={change}
            placeholder={undefined}
            required
            type="date"
            value={draft.startDate}
          />
          <Input
            error={datesReversed ? "This is before the From date." : ""}
            formField="endDate"
            id={undefined}
            label="Through"
            onChange={change}
            placeholder={undefined}
            required
            type="date"
            value={draft.endDate}
          />
        </div>
        <JobCardField onChange={change} trip={trip} value={draft.jobCardId} />
      </fieldset>
      <p className="mt-5 text-[length:var(--portal-meta-size)] text-brand-muted leading-5">
        The team can see your destination and dates. Add leave separately if needed.
      </p>
      {error ? (
        <p className="mt-4 text-portal-danger text-sm" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap gap-3">
        <Button disabled={busy} loading={busy} type="submit" variant="primary">
          Save travel
        </Button>
        <Button disabled={busy} onClick={onCancel} type="button" variant="outline">
          Close without saving
        </Button>
      </div>
    </PortalForm>
  );
}
