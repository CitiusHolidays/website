"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { type ChangeEvent, type ReactNode, useEffect, useId } from "react";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useUnsavedChangesGuard } from "@/components/portal/PortalUnsavedChanges";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { formatCount } from "@/lib/countMessage";
import { usePatchReducer } from "@/lib/portal/patchReducer";
import type { SheetChoices } from "@/lib/portal/sheetReading";
import {
  useTrackedPaginatedQuery as usePaginatedQuery,
  useTrackedQuery as useQuery,
} from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalJobCardOption } from "../portalViewTypes";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { BookedFlightChangesQuestion } from "./BookedFlightChanges";
import { FlightSegmentGroups } from "./FlightSegmentGroups";
import { type FlightImportPlan, planFlightImport } from "./flightImportPlan";
import { SheetReadingPanel } from "./SheetReadingPanel";
import {
  FLIGHT_IMPORT_INITIAL,
  type FlightImportGroup,
  jobCardSelectOptions,
  NO_SHEET_CHOICES,
  parseFlightWorkbookFile,
} from "./spreadsheetModalRuntime";
import {
  ImportFileInput,
  ImportIssueList,
  ImportModalShell,
  ImportSummary,
} from "./spreadsheetModalShell";

const EMPTY_FLIGHT_IMPORT_GROUPS: FlightImportGroup[] = [];
const SAVED_FLIGHTS_PAGE = 50;

export interface FlightImportModalProps {
  close: () => void;
  commitFlightImport: (args: {
    acceptedChanges: string;
    groups: FlightImportGroup[];
    jobCardId: Id<"jobCards">;
  }) => Promise<{ createdSegments: number; updatedSegments: number }>;
  jobCards: PortalJobCardOption[];
  open: boolean;
}

/** Every flight group the Job Card has, not only those the page behind has loaded. */
function useSavedFlights(jobCardId: string) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.imports.listFlightItinerary,
    // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
    jobCardId ? { jobCardId: jobCardId as Id<"jobCards"> } : "skip",
    { initialNumItems: SAVED_FLIGHTS_PAGE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(SAVED_FLIGHTS_PAGE);
    }
  }, [loadMore, status]);
  return { groups: results, isLoading: Boolean(jobCardId) && status !== "Exhausted" };
}

function flightImportStatus({
  asks,
  fileName,
  groupCount,
  isParsing,
  jobCardId,
  leftOut,
  plan,
  problem,
}: {
  /** Flights of travellers with a booking change, and the person has not said to change them. */
  asks: boolean;
  fileName: string;
  groupCount: number;
  isParsing: boolean;
  jobCardId: string;
  /** Rows that need correction, and rows that repeat a flight. */
  leftOut: number;
  plan: FlightImportPlan | null;
  /** Why the file has no flights to upload. */
  problem: string;
}) {
  if (isParsing) {
    return "Reading the file…";
  }
  if (!fileName) {
    return jobCardId ? "Choose a spreadsheet." : "Choose a Job Card and a spreadsheet.";
  }
  if (groupCount === 0) {
    return problem || "No flights found in this file.";
  }
  if (!jobCardId) {
    return "Choose a Job Card to see what will change.";
  }
  if (!plan) {
    return "Checking the flights on this Job Card…";
  }
  return [
    `${plan.createCount} to add`,
    `${plan.updateCount} to update`,
    plan.removed.length > 0 ? `${plan.removed.length} to remove` : "",
    leftOut > 0 ? `${leftOut} not uploaded` : "",
    asks ? "changes to confirm" : "",
  ]
    .filter(Boolean)
    .join(", ");
}

function RemovedFlights({ removed }: { removed: FlightImportPlan["removed"] }) {
  if (removed.length === 0) {
    return null;
  }
  return (
    <section className="col-span-full min-w-0">
      <h3 className="font-medium text-portal-danger text-sm">
        {formatCount(removed.length, "saved flight")} will be removed
      </h3>
      <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
        The file replaces these groups. These saved flights go, and the flights listed below are
        what each group has then.
      </p>
      <ul className="mt-1 text-brand-dark text-sm">
        {removed.map(({ groupName, segment }) => (
          <li className="border-brand-border border-t py-2 first:border-t-0" key={segment.id}>
            {groupName}: {segment.dateLabel}, {segment.airline} {segment.flightNumber},{" "}
            {segment.origin} to {segment.destination}
          </li>
        ))}
      </ul>
    </section>
  );
}

function FlightImportPreview({
  children,
  errors,
  groups,
  isBusy,
  plan,
  repeated,
}: {
  children: ReactNode;
  errors: Parameters<typeof ImportIssueList>[0]["rows"];
  groups: FlightImportGroup[];
  isBusy: boolean;
  plan: FlightImportPlan | null;
  repeated: Parameters<typeof ImportIssueList>[0]["rows"];
}) {
  const segmentCount = groups.reduce((sum, group) => sum + group.segments.length, 0);
  return (
    <EntityModalFieldSection
      columns={1}
      description="Each group in the file replaces the saved group from the same sheet and position."
      title="What will change"
    >
      <ImportSummary
        isBusy={isBusy}
        totals={[
          ["Groups", groups.length],
          ["Segments", segmentCount],
          ["Will be added", plan ? plan.createCount : null],
          ["Will be updated", plan ? plan.updateCount : null],
          ["Will be removed", plan ? plan.removed.length : null],
          ["Need correction", errors.length],
        ]}
      />
      {plan ? children : null}
      {plan ? <RemovedFlights removed={plan.removed} /> : null}
      <ImportIssueList rows={errors} title="Rows needing correction" />
      <ImportIssueList rows={repeated} title="Flights that are in the file twice" />
      <FlightSegmentGroups
        groups={groups.map((group) => ({
          ...group,
          segments: group.segments.map((segment) => ({
            ...segment,
            action: plan ? flightAction(plan, segment.importKey) : undefined,
          })),
        }))}
        showActions
      />
    </EntityModalFieldSection>
  );
}

/**
 * What uploading these groups to the Job Card does, and what it changes for booked travellers. `plan`
 * is null until both are known. The answer counts for exactly the changes it was given to.
 */
function useImportPlan(jobCardId: string, groups: FlightImportGroup[], acceptedChanges: string) {
  const saved = useSavedFlights(jobCardId);
  const isAsked = Boolean(jobCardId) && groups.length > 0;
  const changes = useQuery(
    api.crm.imports.listBookedFlightChanges,
    // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
    isAsked ? { groups, jobCardId: jobCardId as Id<"jobCards"> } : "skip"
  );
  return {
    accepted: !changes || changes.key === acceptedChanges,
    changes: changes ?? null,
    isLoading: saved.isLoading || (isAsked && changes === undefined),
    plan:
      isAsked && !saved.isLoading && changes !== undefined
        ? planFlightImport(groups, saved.groups)
        : null,
  };
}

function flightAction(plan: FlightImportPlan, importKey: string) {
  return plan.updatedKeys.has(importKey) ? "Update" : "Add";
}

export function FlightImportModal({
  open,
  close,
  jobCards = [],
  commitFlightImport,
}: FlightImportModalProps) {
  const toast = usePortalToast();
  const [flightState, patchFlightState] = usePatchReducer(FLIGHT_IMPORT_INITIAL);
  const statusId = useId();
  const { acceptedChanges, choices, jobCardId, fileName, parsed, isParsing, isSaving, error } =
    flightState;
  const setJobCardId = (value: string) => patchFlightState({ jobCardId: value });
  const groups = parsed?.groups || EMPTY_FLIGHT_IMPORT_GROUPS;
  const errors = parsed?.errors || [];
  const repeated = parsed?.repeated || [];
  const { accepted, changes, isLoading, plan } = useImportPlan(
    open ? jobCardId : "",
    groups,
    acceptedChanges
  );
  const setAccepted = (value: boolean) =>
    patchFlightState({ acceptedChanges: (value && changes?.key) || "", error: "" });

  const closeAndReset = () => {
    patchFlightState(FLIGHT_IMPORT_INITIAL);
    close();
  };
  const { requestClose } = useUnsavedChangesGuard({
    busy: () => isSaving,
    close: closeAndReset,
    unsaved: Boolean(fileName) && !isSaving,
  });

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    patchFlightState({
      choices: NO_SHEET_CHOICES,
      error: "",
      fileName: file.name,
      isParsing: true,
      parsed: null,
    });
    try {
      patchFlightState({ parsed: await parseFlightWorkbookFile(file) });
    } catch (err) {
      patchFlightState({
        error: formatConvexError(err, "Unable to read flight spreadsheet."),
      });
    }
    patchFlightState({ isParsing: false });
    event.target.value = "";
  };

  const chooseReading = (next: SheetChoices) => {
    if (parsed) {
      const { reread } = parsed;
      patchFlightState({ choices: next, parsed: { ...reread(next), reread } });
    }
  };

  const handleCommit = async () => {
    if (!plan) {
      return;
    }
    patchFlightState({ error: "", isSaving: true });
    try {
      const result = await commitFlightImport({
        acceptedChanges,
        groups,
        // SAFETY: jobCardId is selected from the validated Job Card options supplied to this modal.
        jobCardId: jobCardId as Id<"jobCards">,
      });
      toast.success(
        `Flight import complete. Created ${formatCount(result.createdSegments, "segment")}; updated ${formatCount(result.updatedSegments, "segment")}${repeated.length > 0 ? `; left out ${formatCount(repeated.length, "repeated row")}` : ""}.`
      );
      closeAndReset();
    } catch (err) {
      patchFlightState({ error: formatConvexError(err, "Flight import failed.") });
    }
    patchFlightState({ isSaving: false });
  };

  return (
    <ImportModalShell
      actions={
        <Button
          aria-describedby={statusId}
          className="portal-primary-btn disabled:opacity-60"
          disabled={!(plan && accepted) || isSaving}
          onClick={handleCommit}
          type="button"
        >
          {isSaving ? "Uploading…" : "Upload Flights"}
        </Button>
      }
      busy={isSaving}
      close={requestClose}
      error={error}
      open={open}
      status={
        error && !parsed
          ? "This file cannot be read. The reason is at the top."
          : flightImportStatus({
              asks: !accepted,
              fileName,
              groupCount: groups.length,
              isParsing,
              jobCardId,
              leftOut: errors.length + repeated.length,
              plan,
              problem: parsed?.reading.problem ?? "",
            })
      }
      statusId={statusId}
      title="Import Flights"
    >
      <SavingFields className="min-w-0" saving={isSaving}>
        <div className="grid gap-4 md:grid-cols-2">
          <Select
            label="Job Card"
            onChange={setJobCardId}
            options={jobCardSelectOptions(jobCards, { required: true })}
            required
            value={jobCardId}
          />
          <ImportFileInput
            fileName={fileName}
            isReading={isParsing}
            label="Flight spreadsheet"
            onChange={handleFile}
          />
        </div>
      </SavingFields>
      {parsed ? (
        <SavingFields className="min-w-0" saving={isSaving}>
          <SheetReadingPanel
            choices={choices}
            key={fileName}
            onChoose={chooseReading}
            reading={parsed.reading}
          />
        </SavingFields>
      ) : null}
      {groups.length + errors.length > 0 ? (
        <FlightImportPreview
          errors={errors}
          groups={groups}
          isBusy={isLoading}
          plan={plan}
          repeated={repeated}
        >
          <BookedFlightChangesQuestion
            accepted={accepted}
            changes={changes}
            onAccept={setAccepted}
          />
        </FlightImportPreview>
      ) : null}
    </ImportModalShell>
  );
}
