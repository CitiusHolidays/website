"use client";

import { api } from "@convex/_generated/api";
import type { PassengerKind } from "@convex/crm/passengerKindPolicy";
import { useQuery } from "convex/react";
import { FileSpreadsheet } from "lucide-react";
import { type ChangeEvent, type DragEvent, useEffect, useId, useRef, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { SavingFields } from "@/components/portal/SavingFields";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import { mapMutationError } from "@/lib/portal/runMutation";
import { sheetKindOf } from "@/lib/portal/sheetKind";
import { type Departure, plural, tripThing } from "@/lib/portal/tripNeeds";
import { PassengerImportModal } from "../../workspace/modals/PassengerImportModal";
import { SheetInPanelContext } from "../../workspace/modals/sheetInPanel";
import { PASSENGER_IMPORT_MODAL_CONFIGS } from "../../workspace/modals/spreadsheetModalConfigs";
import {
  parsePassengerWorkbookFile,
  parseTravellerMasterWorkbookFile,
} from "../../workspace/modals/spreadsheetModalRuntime";
import { usePassengerSheets } from "../../workspace/usePassengerSheets";
import { useActiveOperationReferenceNow } from "../../workspace/usePortalReferenceClock";
import { tripHref } from "../operationsAddress";
import { useOperations } from "../operationsContext";
import { useTripPeople } from "../useTrip";
import { Problem } from "./panelParts";

const KINDS = [
  { label: "A traveller list", value: "traveller" },
  { label: "A passenger list, from Ticketing or the airline", value: "passenger" },
  { label: "A passport sheet", value: "passport" },
  { label: "A visa sheet", value: "visa" },
  { label: "A rooming list", value: "rooming" },
] as const satisfies readonly { label: string; value: PassengerKind }[];

const LOOKS_LIKE = {
  passenger: "a passenger list",
  passport: "a passport sheet",
  rooming: "a rooming list",
  traveller: "a traveller list",
  visa: "a visa sheet",
} as const satisfies Record<PassengerKind, string>;

interface Seen {
  file: File;
  /** Somebody chose the kind, so it is no longer a guess. */
  isChosen: boolean;
  kind: PassengerKind;
  people: number;
  /** Under the headings. All that is known while a column still has to be named. */
  rows: number;
}

/** Reads the sheet both ways it can be read, and says what its columns make it. */
async function look(file: File): Promise<Seen> {
  const [everybody, airline] = await Promise.all([
    parseTravellerMasterWorkbookFile(file),
    parsePassengerWorkbookFile(file),
  ]);
  const kind = sheetKindOf(everybody.reading, airline.reading);
  const { reading, rows, skipped } = kind === "passenger" ? airline : everybody;
  const read = reading.tabs.filter(({ isRead }) => isRead);
  return {
    file,
    isChosen: false,
    kind,
    people: rows.length + skipped.length,
    rows: read.reduce((sum, { rowCount }) => sum + rowCount, 0),
  };
}

/** One place to drop a sheet for this trip: it says what it saw, then what will change, then saves. */
export function SheetReader({
  onSaving,
  trip,
}: {
  /** Says when the sheet is being saved, to whatever chose this trip for it. */
  onSaving?: (saving: boolean) => void;
  trip: Departure;
}) {
  const { finish } = useOperations();
  const { confirm } = usePortalConfirm();
  const kindId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const chooseRef = useRef<HTMLButtonElement>(null);
  /** Back from the report of a sheet, whose panel took the focus with it. */
  const [isBack, setIsBack] = useState(false);
  useEffect(() => {
    if (isBack) {
      chooseRef.current?.focus();
    }
  }, [isBack]);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [state, setState] = useState({ isLooking: false, isOver: false, problem: "" });
  const { commitPassengerImport, previewPassengerImport } = usePassengerSheets();
  const referenceNow = useActiveOperationReferenceNow(true);
  const operations = useQuery(api.crm.imports.listMyPassengerImportOperations, { referenceNow });
  const { people } = useTripPeople(trip.jobCardId);
  /** The person of this name on the trip, when there is only one. */
  const personHref = (fullName: string) => {
    const name = fullName.trim().toLowerCase();
    const [person, other] = people.filter((one) => one.fullName.trim().toLowerCase() === name);
    return person && !other
      ? `${tripHref(trip)}?thing=${tripThing("person", trip, person.id)}`
      : undefined;
  };
  // Another kind or another file would put away the sheet that is being saved, and its report.
  const noteSaving = (saving: boolean) => {
    setIsSaving(saving);
    onSaving?.(saving);
  };
  const commit: typeof commitPassengerImport = (...sheet) => {
    noteSaving(true);
    return commitPassengerImport(...sheet).finally(() => noteSaving(false));
  };
  const take = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setIsBack(false);
    setState({ isLooking: true, isOver: false, problem: "" });
    let problem = "";
    try {
      setSeen(await look(file));
    } catch (error) {
      problem = mapMutationError(error, "This sheet could not be read.");
    }
    setState({ isLooking: false, isOver: false, problem });
  };
  if (!seen) {
    return (
      <>
        {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: Dropping is a second way in; the button inside does the same by keyboard. */}
        <section
          aria-label="Bring a sheet in"
          className="ops-drop"
          data-over={state.isOver || undefined}
          onDragLeave={() => setState({ ...state, isOver: false })}
          onDragOver={(event: DragEvent) => {
            event.preventDefault();
            setState({ ...state, isOver: true });
          }}
          onDrop={(event: DragEvent) => {
            event.preventDefault();
            take(event.dataTransfer.files[0]);
          }}
        >
          <p role={state.isLooking ? "status" : undefined}>
            {state.isLooking
              ? "Looking at the sheet…"
              : "Drop an Excel sheet to bring it in. The kind of sheet is seen from its columns, and you see what changes first."}
          </p>
          <input
            accept=".xlsx"
            aria-label="Choose a sheet"
            className="sr-only"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              take(event.target.files?.[0]);
              event.target.value = "";
            }}
            ref={inputRef}
            tabIndex={-1}
            type="file"
          />
          <Button
            disabled={state.isLooking}
            onClick={() => inputRef.current?.click()}
            ref={chooseRef}
            type="button"
            variant="outline"
          >
            <FileSpreadsheet aria-hidden="true" size={16} /> Choose a sheet
          </Button>
        </section>
        <Problem>{state.problem}</Problem>
      </>
    );
  }
  const config = PASSENGER_IMPORT_MODAL_CONFIGS.find(({ importKind }) => importKind === seen.kind);
  const askOther = async () => {
    const agreed = await confirm({
      confirmLabel: "Choose another",
      message: "Nothing of this sheet is saved yet.",
      title: "Put this sheet away?",
    });
    if (agreed) {
      setSeen(null);
    }
  };
  return (
    <section aria-label="Bring a sheet in" className="grid gap-4">
      <SavingFields saving={isSaving}>
        <div>
          <p>
            <b>
              {seen.isChosen ? "Read as" : "This looks like"} {LOOKS_LIKE[seen.kind]},{" "}
              {seen.people > 0 ? plural(seen.people, "person", "people") : plural(seen.rows, "row")}
              .
            </b>
          </p>
          <p className="ops-small">
            {seen.file.name}{" "}
            <Button className="ops-link" onClick={askOther} type="button">
              Choose another
            </Button>
          </p>
        </div>
        <label className="ops-field" htmlFor={kindId}>
          Not right? It is
          <Select
            className="portal-input min-h-11 w-full"
            id={kindId}
            onValueChange={(value: string) => {
              const kind = KINDS.find((one) => one.value === value)?.value;
              if (kind) {
                setSeen({ ...seen, isChosen: true, kind });
              }
            }}
            options={KINDS}
            value={seen.kind}
          />
        </label>
      </SavingFields>
      {config ? (
        <SheetInPanelContext value={true}>
          <PassengerImportModal
            close={() => finish()}
            commitPassengerImport={commit}
            initialFile={seen.file}
            jobCards={[{ clientName: trip.clientName, id: trip.jobCardId, jobCode: trip.jobCode }]}
            key={seen.kind}
            onAnotherSheet={() => {
              setSeen(null);
              setIsBack(true);
            }}
            onRead={(count) => setSeen({ ...seen, people: count })}
            open
            operations={operations}
            personHref={personHref}
            previewPassengerImport={previewPassengerImport}
            {...config}
          />
        </SheetInPanelContext>
      ) : null}
    </section>
  );
}
