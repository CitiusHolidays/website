"use client";

import { api } from "@convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { Button } from "@/components/ui/application-button";
import { countWords, type Departure, plural } from "@/lib/portal/tripNeeds";
import { useOperations } from "../operationsContext";
import { Problem, useSave } from "./panelParts";

type OpenSheet = FunctionReturnType<typeof api.crm.openImports.listOpenSheets>[number];

/** Where nothing was refused, choosing the sheet again is all it takes. */
function whatToDo(refused: number) {
  return refused > 0
    ? `${plural(refused, "row")} could not be saved, and that has to be put right first. Choose the same sheet again to see why: the reason stands beside the row, in the check or in the report after saving. Put it right, then choose the sheet once more.`
    : "Choose the same sheet again and it goes on.";
}

function StoppedSheet({ sheet }: { sheet: OpenSheet }) {
  const { reader } = useOperations();
  const finishAsItIs = useMutation(api.crm.openImports.finishSheetAsItIs);
  const { confirm } = usePortalConfirm();
  const save = useSave("The sheet that stopped");
  const inWords = `${countWords(sheet.isIn)} of ${countWords(sheet.total)}`;
  if (sheet.state === "under_way") {
    return (
      <div className="ops-reading">
        <p role="status">A sheet is coming in, {inWords} people so far.</p>
        <progress max={sheet.total} value={sheet.isIn}>
          {inWords}
        </progress>
      </div>
    );
  }
  const askFinish = async () => {
    const agreed = await confirm({
      confirmLabel: "Leave it as it is",
      message: `${plural(sheet.total - sheet.isIn, "person of the sheet stays", "people of the sheet stay")} out. You can still choose the sheet again later.`,
      title: "Is this sheet finished?",
    });
    if (agreed) {
      await save.run(() => finishAsItIs({ operationId: sheet.id }));
    }
  };
  return (
    <section className="ops-failed">
      <h4>The sheet stopped at {inWords}</h4>
      <p className="ops-why">
        {whatToDo(sheet.refused)}
        {sheet.startedByName ? ` ${sheet.startedByName} started it.` : ""}
      </p>
      {reader.canEdit ? (
        <div className="ops-do">
          <Button disabled={save.busy} onClick={askFinish} type="button" variant="outline">
            It is finished as it is
          </Button>
        </div>
      ) : null}
      <Problem>{save.problem}</Problem>
    </section>
  );
}

/** Sheets of this trip that are not wholly in. A browser that was closed stops a sheet on the way. */
export function StoppedSheets({ trip }: { trip: Departure }) {
  const sheets = useQuery(api.crm.openImports.listOpenSheets, { jobCardId: trip.jobCardId });
  return sheets?.map((sheet) => <StoppedSheet key={sheet.id} sheet={sheet} />);
}
