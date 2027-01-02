"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalSeatListRow } from "../../workspace/portalViewTypes";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { editedLine } from "../editedLine";
import { askedFact } from "../missingFact";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordJobCard } from "../RecordParts";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import { missingFacts, seatActions } from "./seatRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.seat;

/** A seat allocation, with its whole note. Read by itself when the list has not loaded it. */
export function SeatRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_TICKETING);
  const listed: PortalSeatListRow | undefined = listedRow(workspace.seats, id);
  const read = useTrackedQuery(
    api.crm.ticketing.getSeatListRow,
    readable && !listed ? { seatAllocationId: id } : "skip"
  );
  const seat = useSteadyRow<PortalSeatListRow>(listed ?? read);
  if (seat === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return seat ? (
    <SeatDocument seat={seat} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function SeatDocument({
  seat,
  workspace,
}: {
  seat: PortalSeatListRow;
  workspace: RecordWorkspace;
}) {
  const { main, menu } = seatActions(seat, workspace);
  const asked = askedFact([main, ...menu], missingFacts(seat));
  const traveller = seat.travellerName || "Unassigned";
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={`Seat ${seat.seatNumber}`}
        edited={editedLine(seat.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="seat" status={seat.status} />}
      />
      <RecordBody>
        <RecordTitle title={`Seat ${seat.seatNumber}`} />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          <RecordSection
            facts={[
              { id: "traveller", label: "Traveller", value: traveller },
              {
                id: "job",
                label: "Job Card",
                value: (
                  <RecordJobCard
                    code={seat.jobCode}
                    id={seat.jobCardId}
                    linked={workspace.has(P.VIEW_JOB_CARDS)}
                  />
                ),
              },
              { id: "client", label: "Client", value: seat.clientName },
              { id: "status", label: "Status", value: seat.status },
              { id: "notes", label: "Notes", value: seat.notes?.trim(), wide: true },
            ]}
            title="Allocation"
          />
        </div>
      </RecordBody>
    </>
  );
}
