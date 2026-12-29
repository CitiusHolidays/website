"use client";

import { useState } from "react";
import { EntityModalFieldSection } from "@/components/portal/entityModal/EntityModalFieldSection";
import { Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useFormStillOpen } from "@/components/portal/useFormStillOpen";
import { Button } from "@/components/ui/application-button";
import type { PortalFlightItineraryGroup, PortalJobCardOption } from "../portalViewTypes";
import { formatConvexError } from "../portalWorkspaceListHelpers";
import { FlightSegmentGroups } from "./FlightSegmentGroups";
import {
  buildFlightWorkbook,
  downloadWorkbook,
  jobCardSelectOptions,
} from "./spreadsheetModalRuntime";
import { ImportModalShell, ImportSummary } from "./spreadsheetModalShell";

export interface FlightExportModalProps {
  close: () => void;
  itinerary: PortalFlightItineraryGroup[];
  jobCards: PortalJobCardOption[];
  open: boolean;
}

export function FlightExportModal({
  open,
  close,
  jobCards = [],
  itinerary = [],
}: FlightExportModalProps) {
  const [jobCardId, setJobCardId] = useState("");
  const [error, setError] = useState("");
  const toast = usePortalToast();
  const isWindowOpen = useFormStillOpen(open ? "flightExport" : null);

  const selectedJob = jobCards.find((job) => job.id === jobCardId) || null;
  const groups = itinerary.filter((group) => group.jobCardId === jobCardId);
  const segmentCount = groups.reduce((sum, group) => sum + (group.segments?.length || 0), 0);
  const sheetCount = new Set(groups.map((group) => group.sourceSheet || selectedJob?.jobCode)).size;

  const closeAndReset = () => {
    setJobCardId("");
    setError("");
    close();
  };

  const handleExport = async () => {
    if (!selectedJob || groups.length === 0) {
      return;
    }
    setError("");
    try {
      const workbook = await buildFlightWorkbook(groups, { defaultSheetName: selectedJob.jobCode });
      await downloadWorkbook(workbook, `${selectedJob.jobCode}-flights.xlsx`);
      // Left meanwhile, this window is gone, and closing would close the next one.
      if (isWindowOpen("flightExport")) {
        closeAndReset();
      }
    } catch (err) {
      const message = formatConvexError(err, "Flight export failed.");
      setError(message);
      if (!isWindowOpen("flightExport")) {
        toast.error(message);
      }
    }
  };

  const status = jobCardId ? null : "Choose a Job Card.";

  return (
    <ImportModalShell
      actions={
        <Button
          className="portal-primary-btn disabled:opacity-60"
          disabled={!jobCardId || groups.length === 0}
          onClick={handleExport}
          type="button"
        >
          Download Spreadsheet
        </Button>
      }
      close={closeAndReset}
      error={error}
      open={open}
      status={
        jobCardId && groups.length === 0
          ? "No flight itinerary found for this job card in the flights loaded on this page."
          : status
      }
      subtitle="Select a job card to download a flight itinerary spreadsheet compatible with the import template."
      title="Export Flights"
    >
      <Select
        label="Job Card"
        onChange={setJobCardId}
        options={jobCardSelectOptions(jobCards, { required: true })}
        required
        value={jobCardId}
      />
      {groups.length > 0 ? (
        <EntityModalFieldSection
          columns={1}
          description="Taken from the flights loaded on this page."
          title="What the spreadsheet will hold"
        >
          <ImportSummary
            isBusy={false}
            totals={[
              ["Groups", groups.length],
              ["Segments", segmentCount],
              ["Sheets", sheetCount],
            ]}
          />
          <FlightSegmentGroups groups={groups} />
        </EntityModalFieldSection>
      ) : null}
    </ImportModalShell>
  );
}
