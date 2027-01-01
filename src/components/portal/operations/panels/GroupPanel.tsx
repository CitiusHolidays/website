"use client";

import { api } from "@convex/_generated/api";
import { useState } from "react";
import { Input } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { type Departure, groupName, tripThing } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { useTripGroups } from "../useTrip";
import { PanelForm, PanelMessage, type TripPanelProps, useSave } from "./panelParts";
import { useDatesQuestion } from "./useDatesQuestion";
import { useSaveAgain } from "./useSaveAgain";

function GroupForm({ group, trip }: { group: Departure | null; trip: Departure }) {
  const { finish } = useOperations();
  const create = useDueSoonMutation(api.crm.jobCards.createTravelBatch);
  const update = useSaveAgain(
    useDueSoonMutation(api.crm.jobCards.updateTravelBatch),
    ({ travelBatchId }) => travelBatchId
  );
  const save = useSave();
  const isRight = useDatesQuestion();
  const [before] = useState({
    confirmedPax: String(group?.confirmedPax ?? ""),
    destination: (group ?? trip).destination,
    travelEndDate: (group ?? trip).endDate ?? "",
    travelStartDate: (group ?? trip).startDate ?? "",
  });
  const [draft, setDraft] = useState(before);
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(before));
  const set = (name: keyof typeof draft) => (value: string) =>
    setDraft((now) => ({ ...now, [name]: value }));
  const send = async (form: HTMLFormElement) => {
    if (!(await isRight(draft, before, form))) {
      return;
    }
    const fields = {
      confirmedPax: Number(draft.confirmedPax) || 0,
      destination: draft.destination,
      travelEndDate: draft.travelEndDate,
      travelStartDate: draft.travelStartDate,
    };
    const isSaved = await save.run(() =>
      group?.travelBatchId
        ? update({
            ...fields,
            seen: group.isPostponed
              ? // The group still has its old dates, which this form does not show.
                { confirmedPax: group.confirmedPax }
              : {
                  confirmedPax: group.confirmedPax,
                  travelEndDate: before.travelEndDate,
                  travelStartDate: before.travelStartDate,
                },
            travelBatchId: group.travelBatchId,
          })
        : create({ ...fields, jobCardId: trip.jobCardId })
    );
    if (isSaved) {
      finish({
        message: "The group is saved.",
        next: tripThing("details", {
          jobCardId: trip.jobCardId,
          travelBatchId: trip.travelBatchId,
        }),
      });
    }
  };
  const problems = () => ({
    confirmedPax: Number(draft.confirmedPax) >= 1 ? "" : "Say how many people go in this group.",
    travelEndDate:
      draft.travelStartDate && draft.travelEndDate && draft.travelEndDate < draft.travelStartDate
        ? "It comes back before it leaves."
        : "",
  });
  return (
    <PanelForm label="Save" onSave={send} problems={problems} save={save}>
      <h3 className="ops-panel-say">{group ? `Change ${groupName(group)}` : "Add a group"}</h3>
      {group ? null : (
        <p className="ops-why">
          For people who go on different dates. Then you can move people into it.
        </p>
      )}
      <div className="ops-grid">
        <Input
          fieldKey="travelStartDate"
          label="Leaves on"
          onChange={set("travelStartDate")}
          required
          type="date"
          value={draft.travelStartDate}
        />
        <Input
          fieldKey="travelEndDate"
          label="Comes back on"
          onChange={set("travelEndDate")}
          required
          type="date"
          value={draft.travelEndDate}
        />
        <Input
          fieldKey="confirmedPax"
          label="Number of people"
          min="1"
          onChange={set("confirmedPax")}
          required
          type="number"
          value={draft.confirmedPax}
        />
        <Input
          fieldKey="destination"
          label="Where to"
          onChange={set("destination")}
          value={draft.destination}
        />
      </div>
    </PanelForm>
  );
}

export function GroupPanel({ id, trip }: TripPanelProps) {
  const groups = useTripGroups(trip.jobCardId);
  const group = groups?.find(({ travelBatchId }) => travelBatchId === id) ?? null;
  if (id !== "new" && !group) {
    return (
      <PanelMessage busy={!groups}>
        {groups ? "This group is not here any more." : "Opening…"}
      </PanelMessage>
    );
  }
  return <GroupForm group={group} trip={trip} />;
}
