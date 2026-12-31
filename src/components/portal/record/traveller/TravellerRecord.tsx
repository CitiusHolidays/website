"use client";

import { PhoneMessagesSection } from "../../phoneMessages/PhoneMessagesSection";
import type { PortalTravellerListRow } from "../../workspace/portalViewTypes";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { useTravellerRow } from "../useTravellerRow";
import { travellerActions, travellerAttention, travellerSections } from "./travellerRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.traveller;

/** A traveller with their trip, their documents' progress and how to reach them. */
export function TravellerRecord({ id, workspace }: RecordDocumentProps) {
  const { readable, row } = useTravellerRow(id, workspace);
  return (
    <RecordGate area={AREA} noun={NOUN} readable={readable} row={row} workspace={workspace}>
      {(traveller) => <TravellerDocument traveller={traveller} workspace={workspace} />}
    </RecordGate>
  );
}

function TravellerDocument({
  traveller,
  workspace,
}: {
  traveller: PortalTravellerListRow;
  workspace: RecordWorkspace;
}) {
  const { main, menu } = travellerActions(traveller, workspace);
  return (
    <FactsRecord
      actions={menu}
      area={AREA}
      chips={travellerAttention(traveller)}
      code={traveller.fullName}
      main={main}
      noun={NOUN}
      sections={travellerSections(traveller, workspace)}
      title={traveller.fullName}
    >
      <PhoneMessagesSection
        fullName={traveller.fullName}
        id={String(traveller.id)}
        key={String(traveller.id)}
        toast={workspace.toast}
      />
    </FactsRecord>
  );
}
