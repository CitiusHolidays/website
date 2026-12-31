"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { Download } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { Checkbox } from "@/components/ui/application-checkbox";
import type { PassengerExportKind } from "@/lib/portal/passengerExportContract";
import { mapMutationError } from "@/lib/portal/runMutation";
import { plural } from "@/lib/portal/tripNeeds";
import { usePassengerSheets } from "../../workspace/usePassengerSheets";
import { useActiveOperationReferenceNow } from "../../workspace/usePortalReferenceClock";
import { useOperations } from "../operationsContext";
import { useSheets } from "../useSheetKinds";
import { isGoing, useTripPeople } from "../useTrip";
import { PanelBody, Problem, type TripPanelProps } from "./panelParts";
import { SheetReader } from "./SheetReader";
import { StoppedSheets } from "./StoppedSheets";

async function saveFile(url: string, fileName: string) {
  const response = await fetch(url, { credentials: "same-origin" });
  if (!response.ok) {
    throw new Error("The sheet could not be downloaded. Try again.");
  }
  const address = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = address;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(address);
}

/** Makes one sheet on the server and saves it as soon as it is there. */
function useDownload(jobCardId: Id<"jobCards">) {
  const { getPassengerExportDownload, startPassengerExport } = usePassengerSheets();
  const referenceNow = useActiveOperationReferenceNow(true);
  const operations = useQuery(api.crm.imports.listMyPassengerExportOperations, { referenceNow });
  const [asked, setAsked] = useState<{ id: string; kind: PassengerExportKind } | null>(null);
  const [problem, setProblem] = useState("");
  const run = operations?.find(({ id }) => id === asked?.id);
  const hasFailed = run?.status === "failed" || run?.stalled === true;
  const readyId = run?.status === "completed" ? run.id : null;
  const download = useEffectEvent(async (operationId: NonNullable<typeof readyId>) => {
    const file = await getPassengerExportDownload({ operationId });
    await saveFile(file.url, file.fileName);
  });
  useEffect(() => {
    if (readyId) {
      download(readyId).catch((error) =>
        setProblem(mapMutationError(error, "The sheet could not be downloaded. Try again."))
      );
    }
  }, [readyId]);
  const start = async (kind: PassengerExportKind, verifiedPassportsOnly: boolean | undefined) => {
    setProblem("");
    setAsked({ id: "", kind });
    try {
      const { operationId } = await startPassengerExport({
        exportKind: kind,
        jobCardId,
        verifiedPassportsOnly,
      });
      setAsked({ id: operationId, kind });
    } catch (error) {
      setAsked(null);
      setProblem(mapMutationError(error, "The sheet could not be made. Try again."));
    }
  };
  return {
    making: asked && !readyId && !hasFailed ? asked.kind : null,
    problem: hasFailed ? "The sheet could not be made. Try again." : problem,
    start,
  };
}

type Sheets = ReturnType<typeof useSheets>;

function Downloads({ sheets, trip }: Pick<TripPanelProps, "trip"> & { sheets: Sheets }) {
  const { reader } = useOperations();
  const { isComplete, people } = useTripPeople(trip.jobCardId);
  const going = people.filter(isGoing).length;
  const off = people.length - going;
  const [leavesOut, setLeavesOut] = useState(true);
  const { making, problem, start } = useDownload(trip.jobCardId);
  const notCompared = people.filter(
    (person) =>
      isGoing(person) && ["correction_required", "pending"].includes(person.passportCheckStatus)
  ).length;
  return (
    <>
      <h4 className="ops-sub">Download</h4>
      {isComplete && notCompared > 0 && reader.readsPassports ? (
        <label className="ops-tick" htmlFor="sheets-compared">
          <Checkbox
            checked={leavesOut}
            id="sheets-compared"
            onCheckedChange={(checked) => setLeavesOut(checked === true)}
          />
          <span>
            Leave out the {plural(notCompared, "passport")} nobody has compared yet. Their rows
            stay, with the passport blank.
          </span>
        </label>
      ) : null}
      {isComplete && off > 0 ? (
        <p className="ops-why">
          {plural(going, "person", "people")}. {off} not travelling {off === 1 ? "is" : "are"} left
          out. Only the traveller list keeps them, marked.
        </p>
      ) : null}
      <Problem>{problem}</Problem>
      <ul className="ops-names">
        {sheets.map(({ kind, name, what }) => (
          <li key={kind}>
            <span className="min-w-0">
              <b>{name}</b>
              <span className="ops-small">{what}</span>
            </span>
            <Button
              aria-label={`Download ${name}`}
              disabled={making !== null}
              onClick={() => start(kind, kind === "exceptions" ? undefined : leavesOut)}
              type="button"
              variant="small"
            >
              <Download aria-hidden="true" size={16} />{" "}
              {making === kind ? "Making it…" : "Download"}
            </Button>
          </li>
        ))}
      </ul>
    </>
  );
}

export function SheetsPanel({ trip }: TripPanelProps) {
  const { reader } = useOperations();
  const sheets = useSheets();
  return (
    <PanelBody
      title="Sheets"
      why={reader.canEdit || sheets.length > 0 ? undefined : "Operations makes the sheets."}
    >
      {reader.canEdit ? (
        <>
          <StoppedSheets trip={trip} />
          <SheetReader trip={trip} />
        </>
      ) : null}
      {sheets.length > 0 ? <Downloads sheets={sheets} trip={trip} /> : null}
    </PanelBody>
  );
}
