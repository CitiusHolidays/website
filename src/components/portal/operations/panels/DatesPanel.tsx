"use client";

import { api } from "@convex/_generated/api";
import Link from "next/link";
import { useState } from "react";
import { Input } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { changedFields } from "@/lib/portal/recordChanges";
import { type Departure, tripName, tripThing } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { PanelBody, PanelForm, type TripPanelProps, useSave } from "./panelParts";
import { useDatesQuestion } from "./useDatesQuestion";
import { useSaveAgain } from "./useSaveAgain";

function DatesForm({ trip }: { trip: Departure }) {
  const { finish } = useOperations();
  const update = useSaveAgain(
    useDueSoonMutation(api.crm.jobCards.update),
    ({ jobCardId }) => jobCardId
  );
  const save = useSave(`The dates of ${tripName(trip)}`);
  const isRight = useDatesQuestion();
  const [before] = useState({
    travelEndDate: trip.endDate ?? "",
    travelStartDate: trip.startDate ?? "",
  });
  const [draft, setDraft] = useState(before);
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(before));
  const send = async (form: HTMLFormElement) => {
    if (!(await isRight(draft, before, form))) {
      return;
    }
    // A date that stays as it was is not sent: a colleague can have set another one meanwhile.
    const changes = changedFields({ current: draft, opened: before });
    const isSaved = await save.run(async () => {
      if (changes) {
        await update({ ...changes.fields, jobCardId: trip.jobCardId, seen: changes.seen });
      }
    });
    if (isSaved) {
      // Opened from the trip's details, it goes back there. A trip that had no dates is done with.
      finish({
        message: "The dates are saved.",
        next: before.travelStartDate ? tripThing("details", trip) : undefined,
      });
    }
  };
  const problems = () => ({
    travelEndDate:
      draft.travelEndDate && draft.travelEndDate < draft.travelStartDate
        ? "It comes back before it leaves."
        : "",
  });
  return (
    <PanelForm label="Save the dates" onSave={send} problems={problems} save={save}>
      <h3 className="ops-panel-say">
        {trip.isPostponed ? "When does it travel now?" : "When does it travel?"}
      </h3>
      <p className="ops-why">
        The dates are saved on the Job Card. The days by which everything has to be ready follow
        from them.
      </p>
      <div className="ops-grid">
        <Input
          fieldKey="travelStartDate"
          label="Leaves on"
          onChange={(travelStartDate: string) => setDraft((now) => ({ ...now, travelStartDate }))}
          required
          type="date"
          value={draft.travelStartDate}
        />
        <Input
          fieldKey="travelEndDate"
          label="Comes back on"
          onChange={(travelEndDate: string) => setDraft((now) => ({ ...now, travelEndDate }))}
          required
          type="date"
          value={draft.travelEndDate}
        />
      </div>
    </PanelForm>
  );
}

/** The dates of the whole trip. They belong to the Job Card, which only some may change. */
export function DatesPanel({ trip }: TripPanelProps) {
  return trip.canSetDates ? (
    <DatesForm trip={trip} />
  ) : (
    <PanelBody
      title={trip.isPostponed ? "The new dates are missing" : "The dates are missing"}
      why="The trip's own Operations person, the Operations Head or an Admin sets them."
    >
      <Link className="ops-link" href={`/portal/job-cards/${trip.jobCardId}`} prefetch={false}>
        Open {trip.jobCode}
      </Link>
    </PanelBody>
  );
}
