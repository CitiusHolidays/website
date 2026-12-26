"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { VISA_COLUMNS } from "../../workspace/operations/operationsColumns";
import type { PortalVisaListRow } from "../../workspace/portalViewTypes";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps } from "../recordTypes";
import { listedRow } from "../useRecordRow";
import { visaActions } from "./visaRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.visa;

/** One traveller's visa: its status, appointment and notes. */
export function VisaRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_VISA);
  const listed: PortalVisaListRow | undefined = listedRow(workspace.visas, id);
  const read = useTrackedQuery(
    api.crm.visa.getListRow,
    readable && !listed ? { visaRecordId: id } : "skip"
  );
  return (
    <RecordGate<PortalVisaListRow>
      area={AREA}
      noun={NOUN}
      readable={readable}
      row={listed ?? read}
      workspace={workspace}
    >
      {(visa) => {
        const { main, menu } = visaActions(visa, workspace);
        const facts = (...ids: string[]) =>
          columnFacts(VISA_COLUMNS, visa, ids, {
            values: { job: <JobCardFact has={workspace.has} row={visa} /> },
            wide: ["notes"],
          });
        return (
          <FactsRecord
            actions={menu}
            area={AREA}
            chips={[{ id: "job", label: visa.jobCode }]}
            code={visa.travellerName}
            main={main}
            noun={NOUN}
            sections={[
              { facts: facts("status", "appointment", "hub", "notes"), title: "Visa" },
              { facts: facts("traveller", "job", "travel-batch"), title: "Trip" },
            ]}
            state={<StatusBadge domain="visa" status={visa.status} />}
            title={visa.travellerName}
          />
        );
      }}
    </RecordGate>
  );
}
