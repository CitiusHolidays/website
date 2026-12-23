"use client";

import { useState } from "react";
import { PassportUpload } from "../../workspace/operations/PassportUpload";
import { PASSPORT_COLUMNS } from "../../workspace/operations/passportColumns";
import { usePassportScans } from "../../workspace/operations/usePassportScans";
import type { PortalPassportTravellerRow } from "../../workspace/portalViewTypes";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { useTravellerRow } from "../useTravellerRow";
import { passportActions, passportScanFact } from "./passportRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.passport;

/** A traveller's passport scan: where it stands, and opening, adding or deleting it. */
export function PassportRecord({ id, workspace }: RecordDocumentProps) {
  const { readable, row } = useTravellerRow(id, workspace);
  return (
    <RecordGate area={AREA} noun={NOUN} readable={readable} row={row} workspace={workspace}>
      {(traveller) => <PassportDocument traveller={traveller} workspace={workspace} />}
    </RecordGate>
  );
}

function PassportDocument({
  traveller,
  workspace,
}: {
  traveller: PortalPassportTravellerRow;
  workspace: RecordWorkspace;
}) {
  const [uploading, setUploading] = useState(false);
  const { deleteScan, openScan } = usePassportScans(workspace.removePassport);
  const upload = () => setUploading(true);
  const closeUpload = () => setUploading(false);
  const { main, menu } = passportActions(traveller, workspace, { deleteScan, openScan, upload });
  const facts = (...ids: string[]) =>
    columnFacts(PASSPORT_COLUMNS, traveller, ids, {
      values: { "job-code": <JobCardFact has={workspace.has} row={traveller} /> },
    });
  return (
    <>
      <FactsRecord
        actions={menu}
        area={AREA}
        chips={[{ id: "job", label: traveller.jobCode }]}
        code={traveller.fullName}
        main={main}
        noun={NOUN}
        sections={[
          {
            facts: [...facts("passport-scan-status"), passportScanFact(traveller, workspace)],
            title: "Passport",
          },
          { facts: facts("traveller", "job-code", "client", "travel-batch"), title: "Trip" },
        ]}
        title={traveller.fullName}
      />
      <PassportUpload
        encryptAndStorePassport={workspace.encryptAndStorePassport}
        generateUploadUrl={workspace.generateUploadUrl}
        onClose={closeUpload}
        traveller={uploading ? traveller : null}
      />
    </>
  );
}
