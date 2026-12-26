"use client";

import { ROOMING_COLUMNS } from "../../workspace/operations/operationsColumns";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps } from "../recordTypes";
import { useTravellerRow } from "../useTravellerRow";
import { roomingActions } from "./roomingRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.rooming;

/** Where a traveller sleeps, and what the hotel should know about them. */
export function RoomingRecord({ id, workspace }: RecordDocumentProps) {
  const { readable, row } = useTravellerRow(id, workspace);
  return (
    <RecordGate area={AREA} noun={NOUN} readable={readable} row={row} workspace={workspace}>
      {(traveller) => {
        const facts = (...ids: string[]) =>
          columnFacts(ROOMING_COLUMNS, traveller, ids, {
            values: { job: <JobCardFact has={workspace.has} row={traveller} /> },
            wide: ["hotel-allocation", "special-requests"],
          });
        return (
          <FactsRecord
            actions={roomingActions(traveller, workspace)}
            area={AREA}
            chips={[
              { id: "job", label: traveller.jobCode },
              { id: "room", label: traveller.roomType },
            ]}
            code={traveller.fullName}
            noun={NOUN}
            sections={[
              { facts: facts("room-type", "food", "hotel-allocation"), title: "Room" },
              { facts: facts("special-requests"), title: "Requests" },
              { facts: facts("name", "job", "travel-batch", "hub"), title: "Trip" },
            ]}
            title={traveller.fullName}
          />
        );
      }}
    </RecordGate>
  );
}
