"use client";

import { useState } from "react";
import { PassportCheckDialog } from "../../workspace/operations/PassportCheckDialog";
import { PassportUpload } from "../../workspace/operations/PassportUpload";
import { PASSPORT_COLUMNS } from "../../workspace/operations/passportColumns";
import { usePassportCheck } from "../../workspace/operations/usePassportCheck";
import { usePassportScans } from "../../workspace/operations/usePassportScans";
import type { PortalPassportTravellerRow } from "../../workspace/portalViewTypes";
import { columnFacts } from "../columnFacts";
import { JobCardFact } from "../JobCardFact";
import { FactsRecord, RecordGate } from "../ListRecord";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { useTravellerRow } from "../useTravellerRow";
import { passportActions, passportCheckFacts, passportScanFact } from "./passportRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.passport;

/** A traveller's passport: where its scan and its check stand, and what can be done about them. */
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
  // The next traveller to check comes from the list beside the record.
  const passportCheck = usePassportCheck(workspace.filteredPassportTravellers);
  const check = () => passportCheck.start(traveller);
  const upload = () => setUploading(true);
  const closeUpload = () => setUploading(false);
  const { main, menu } = passportActions(traveller, workspace, {
    check,
    deleteScan,
    openScan,
    upload,
  });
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
            facts: [
              ...facts("passport-scan-status"),
              passportScanFact(traveller, workspace),
              ...passportCheckFacts(traveller, workspace),
            ],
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
      <PassportCheckDialog run={passportCheck} />
    </>
  );
}
