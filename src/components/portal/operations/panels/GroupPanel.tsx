"use client";

import { api } from "@convex/_generated/api";
import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useState } from "react";
import { Input } from "@/components/portal/PortalModalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { useDueSoonMutation } from "@/components/portal/useDueSoonMutation";
import { allTogether, changedFields } from "@/lib/portal/recordChanges";
import { type Departure, groupName, tripName, tripThing } from "@/lib/portal/tripNeeds";
import { mayChangeGroups } from "../offered";
import { useOperations } from "../operationsContext";
import { useTripGroups } from "../useTrip";
import { PanelForm, PanelMessage, type TripPanelProps, useSave } from "./panelParts";
import { useDatesQuestion } from "./useDatesQuestion";
import { useSaveAgain } from "./useSaveAgain";

type StoredGroup = FunctionReturnType<typeof api.crm.jobCards.listTravelBatches>["page"][number];
type DateOrPlace = "destination" | "travelEndDate" | "travelStartDate";
const AT_ONCE = 100;

/**
 * The group as it is stored, live. The form can show something else: the trip's dates and destination
 * for a group without its own, and no dates at all once the trip is postponed.
 */
function useStoredGroup(jobCardId: string, id: string) {
  const { loadMore, results, status } = usePaginatedQuery(
    api.crm.jobCards.listTravelBatches,
    id === "new" ? "skip" : { jobCardId },
    { initialNumItems: AT_ONCE }
  );
  const stored = results.find((one) => one.id === id);
  useEffect(() => {
    if (status === "CanLoadMore" && !stored) {
      loadMore(AT_ONCE);
    }
  }, [loadMore, status, stored]);
  return stored ?? (status === "Exhausted" ? null : undefined);
}

const asSaved = (draft: { confirmedPax: string } & Record<DateOrPlace, string>) => ({
  ...draft,
  confirmedPax: Number(draft.confirmedPax) || 0,
});

const seenOf = ({ confirmedPax, destination, travelEndDate, travelStartDate }: StoredGroup) => ({
  confirmedPax,
  destination,
  travelEndDate,
  travelStartDate,
});

function GroupForm({
  group,
  stored,
  trip,
}: {
  group: Departure | null;
  stored: StoredGroup | null;
  trip: Departure;
}) {
  const { finish } = useOperations();
  const create = useDueSoonMutation(api.crm.jobCards.createTravelBatch);
  const update = useSaveAgain(
    useDueSoonMutation(api.crm.jobCards.updateTravelBatch),
    ({ travelBatchId }) => travelBatchId
  );
  const save = useSave(group ? groupName(group) : `The new group of ${tripName(trip)}`);
  const isRight = useDatesQuestion();
  const [before] = useState({
    confirmedPax: String(group?.confirmedPax ?? ""),
    destination: (group ?? trip).destination,
    travelEndDate: (group ?? trip).endDate ?? "",
    travelStartDate: (group ?? trip).startDate ?? "",
  });
  const [storedBefore] = useState(stored && seenOf(stored));
  const [draft, setDraft] = useState(before);
  useReportUnsavedChanges(JSON.stringify(draft) !== JSON.stringify(before));
  const set = (name: keyof typeof draft) => (value: string) =>
    setDraft((now) => ({ ...now, [name]: value }));
  const send = async (form: HTMLFormElement) => {
    if (!(await isRight(draft, before, form))) {
      return;
    }
    const isSaved = await save.run(async () => {
      if (!(stored && storedBefore)) {
        await create({ ...asSaved(draft), jobCardId: trip.jobCardId });
        return;
      }
      const changes = changedFields({
        current: asSaved(draft),
        opened: asSaved(before),
        // A group that only shows the trip's dates gets its own, and one alone would not show.
        together: stored.travelStartDate ? {} : allTogether("travelEndDate", "travelStartDate"),
      });
      if (changes) {
        const seen = Object.entries(storedBefore).filter(([name]) => name in changes.seen);
        await update({
          ...changes.fields,
          seen: Object.fromEntries(seen),
          travelBatchId: stored.id,
        });
      }
    });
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
  const stored = useStoredGroup(trip.jobCardId, id);
  if (id !== "new" && !(group && stored)) {
    const isGone = groups !== undefined && (!group || stored === null);
    return (
      <PanelMessage busy={!isGone}>
        {isGone ? "This group is not here any more." : "Opening…"}
      </PanelMessage>
    );
  }
  if (!mayChangeGroups(group ?? trip)) {
    return <PanelMessage>Operations of this trip keeps its groups.</PanelMessage>;
  }
  return <GroupForm group={group} stored={stored ?? null} trip={trip} />;
}
