"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { usePortalToast } from "@/components/portal/PortalToast";
import { formatDisplayDate } from "@/lib/formatDate";
import { NOTHING_CHANGED } from "@/lib/portal/modalCommands/saveChanges";
import { closeRecordLink, openRecordLink } from "@/lib/portal/recordLink";
import { TripForm } from "../../travel/schedule/TripForm";
import { TripJobCardLink } from "../../travel/schedule/TripJobCardLink";
import { TRIP_COLUMNS } from "../../travel/schedule/tripColumns";
import {
  hiddenJobCard,
  NO_JOB_CARD,
  type ScheduledTrip,
  scheduleTrips,
} from "../../travel/schedule/trips";
import { travelError } from "../../travel/travelPresentation";
import { Badge } from "../../workspace/portalWorkspaceListUi";
import { columnFacts } from "../columnFacts";
import { editedLine } from "../editedLine";
import { RecordGate } from "../ListRecord";
import { RecordBody, RecordHeader, RecordTitle } from "../RecordDocument";
import { type RecordFact, RecordSection } from "../RecordSection";
import { listedRow } from "../useRecordRow";

const AREA = "Travel schedule";
const NOUN = "trip";
const KIND = "trip";
const SAVED = "Travel saved.";
const FETCHING = { canFetch: true };

type TravelAccess = FunctionReturnType<typeof api.crm.staffTravel.getAccess> | undefined;

/** One person's trip, with the form that changes it and the question that cancels it. */
export function TripRecord({
  id,
  referenceDate,
  trips,
}: {
  id: string;
  /** Today, which decides whether a trip is current, coming or past. */
  referenceDate: string;
  trips: readonly ScheduledTrip[] | undefined;
}) {
  const listed = listedRow(trips, id);
  const read = useQuery(
    api.crm.staffTravel.getListRow,
    listed ? "skip" : { referenceDate, travelId: id }
  );
  return (
    <RecordGate<ScheduledTrip>
      area={AREA}
      noun={NOUN}
      readable
      row={listed ?? (read && scheduleTrips([read], referenceDate)[0])}
      workspace={FETCHING}
    >
      {(trip) => <TripDocument trip={trip} />}
    </RecordGate>
  );
}

/** The form for a trip that is not recorded yet, for anyone with a staff record of their own. */
export function NewTrip({ access }: { access: TravelAccess }) {
  const toast = usePortalToast();
  const saved = (id: string) => {
    openRecordLink({ id, kind: KIND });
    toast.success(SAVED);
  };
  return (
    <RecordGate<NonNullable<TravelAccess>>
      area={AREA}
      noun={NOUN}
      readable
      row={access && !access.staffId ? null : access}
      workspace={FETCHING}
    >
      {({ canManageOthers }) => (
        <>
          <RecordHeader area={AREA} code="New trip" noun={NOUN} state="Not saved yet" />
          <RecordBody>
            <RecordTitle title="Add travel" />
            <TripForm
              canManageOthers={canManageOthers}
              onCancel={closeRecordLink}
              onSaved={saved}
              trip={null}
            />
          </RecordBody>
        </>
      )}
    </RecordGate>
  );
}

function tripFacts(trip: ScheduledTrip): RecordFact[] {
  return columnFacts(TRIP_COLUMNS, trip, ["destination", "dates", "job-card"], {
    values: {
      dates: `${formatDisplayDate(trip.startDate)} to ${formatDisplayDate(trip.endDate)}`,
      "job-card": trip.jobCardId ? (
        <TripJobCardLink trip={trip} />
      ) : (
        (hiddenJobCard(trip) ?? NO_JOB_CARD)
      ),
    },
    wide: ["destination", "dates"],
  });
}

/** Cancelling asks first; the drawer closes once the trip has left team travel. */
function useCancelTrip(trip: ScheduledTrip) {
  const cancel = useMutation(api.crm.staffTravel.cancel);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const cancelTrip = async () => {
    try {
      await cancel({ travelId: trip.id });
    } catch (failure) {
      throw new Error(travelError(failure, "Travel could not be cancelled. Try again."), {
        cause: failure,
      });
    }
    closeRecordLink();
    toast.success("Trip cancelled.");
  };
  return async () => {
    await confirm({
      cancelLabel: "Keep trip",
      confirmLabel: "Cancel trip",
      losesWork: true,
      message: "Cancel this trip? It leaves team travel.",
      onConfirm: cancelTrip,
      title: "Cancel trip",
    });
  };
}

function TripDocument({ trip }: { trip: ScheduledTrip }) {
  const [editing, setEditing] = useState(false);
  const toast = usePortalToast();
  const cancelTrip = useCancelTrip(trip);
  const canChange = trip.canManage && trip.status !== "cancelled" && !editing;
  const edit = { id: "edit", label: "Edit trip", onSelect: () => setEditing(true) };
  const saved = (_id: string, written: boolean) => {
    setEditing(false);
    toast.success(written ? SAVED : NOTHING_CHANGED);
  };
  return (
    <>
      <RecordHeader
        actions={
          canChange
            ? [{ danger: true, id: "cancel", label: "Cancel trip", onSelect: cancelTrip }]
            : []
        }
        area={AREA}
        code={trip.personName}
        edited={editedLine(trip.updatedAt)}
        main={canChange ? edit : null}
        noun={NOUN}
        state={<Badge label={trip.when.label} tone={trip.when.tone} />}
      />
      {editing ? (
        <RecordBody key="edit">
          <RecordTitle title={`Edit ${trip.personName}'s trip`} />
          <TripForm
            canManageOthers={false}
            onCancel={() => setEditing(false)}
            onSaved={saved}
            trip={trip}
          />
        </RecordBody>
      ) : (
        <RecordBody key="read">
          <RecordTitle title={trip.personName} />
          <div className="mt-6">
            <RecordSection facts={tripFacts(trip)} title="Trip" />
          </div>
        </RecordBody>
      )}
    </>
  );
}
