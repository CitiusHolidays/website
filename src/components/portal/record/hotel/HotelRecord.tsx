"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { HOTEL_COLUMNS } from "../../workspace/operations/operationsColumns";
import type { PortalHotelListRow } from "../../workspace/portalViewTypes";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps } from "../recordTypes";
import { listedRow } from "../useRecordRow";
import { hotelActions } from "./hotelRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.hotel;

/** One hotel stay of a Job Card. */
export function HotelRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_OPERATIONS);
  const listed: PortalHotelListRow | undefined = listedRow(workspace.hotels, id);
  const read = useTrackedQuery(
    api.crm.ops.getHotelListRow,
    readable && !listed ? { hotelId: id } : "skip"
  );
  return (
    <RecordGate<PortalHotelListRow>
      area={AREA}
      noun={NOUN}
      readable={readable}
      row={listed ?? read}
      workspace={workspace}
    >
      {(hotel) => {
        const { main, menu } = hotelActions(hotel, workspace);
        const facts = (...ids: string[]) =>
          columnFacts(HOTEL_COLUMNS, hotel, ids, {
            values: { job: <JobCardFact has={workspace.has} row={hotel} /> },
            wide: ["instructions"],
          });
        return (
          <FactsRecord
            actions={menu}
            area={AREA}
            chips={[
              { id: "city", label: hotel.city },
              { id: "job", label: hotel.jobCode },
            ]}
            code={hotel.name}
            main={main}
            noun={NOUN}
            sections={[
              {
                facts: facts("hotel", "city", "check-in", "check-out", "instructions"),
                title: "Stay",
              },
              { facts: facts("job", "client"), title: "Job" },
            ]}
            title={hotel.name}
          />
        );
      }}
    </RecordGate>
  );
}
