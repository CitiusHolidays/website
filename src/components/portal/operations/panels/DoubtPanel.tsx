"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAction, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { usePortalConfirm } from "@/components/portal/PortalConfirmDialog";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input, Select } from "@/components/portal/PortalModalForm";
import { usePortalToast } from "@/components/portal/PortalToast";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { mapMutationError } from "@/lib/portal/runMutation";
import { groupName, personName, tripThing } from "@/lib/portal/tripNeeds";
import { PassportFieldInputs } from "../../workspace/operations/PassportCheckFields";
import { PassportCheckScanPane } from "../../workspace/operations/PassportCheckScanPane";
import {
  dateProblems,
  draftOf,
  fieldsOf,
  PASSPORT_FIELDS,
} from "../../workspace/operations/passportCheckPresentation";
import { useOperations } from "../operationsContext";
import { useTripPeople } from "../useTrip";
import { PanelMessage, Problem, type TripPanelProps, useSave, useSayIfGone } from "./panelParts";
import { usePicture } from "./usePicture";

type Opened = FunctionReturnType<typeof api.crm.tripPassports.openWaiting>;

const fieldLabel = (name: string) =>
  PASSPORT_FIELDS.find((field) => field.name === name)?.label.toLowerCase() ?? name;

/** Who this passport belongs to: somebody new, or somebody on the trip already. */
function WhoseField({
  onChange,
  opened,
  trip,
  value,
}: Pick<TripPanelProps, "trip"> & {
  onChange: (value: string) => void;
  opened: Opened;
  value: string;
}) {
  const { people } = useTripPeople(trip.jobCardId);
  const suggested = new Set<string>(opened.candidates.map(({ id }) => id));
  const batches = opened.travelBatches;
  const options = [
    ...(batches.length > 0
      ? batches.map(({ id, label }) => ({ label: `Somebody new, in ${label}`, value: `new:${id}` }))
      : [{ label: "Somebody new, add them", value: "new:" }]),
    ...opened.candidates.map(({ fullName, id }) => ({
      label: `The same person as ${personName(fullName)}`,
      value: id,
    })),
    ...people
      .filter(({ id }) => !suggested.has(id))
      .map(({ fullName, id }) => ({ label: personName(fullName), value: id })),
  ];
  return (
    <div className="col-span-full">
      <Select
        fieldKey="whose"
        label="Whose passport is this?"
        onChange={onChange}
        options={[{ label: "Choose who this is", value: "" }, ...options]}
        required
        value={value}
      />
    </div>
  );
}

const KEPT_WITHOUT =
  "Undone. The person stays on the trip without this passport, because somebody worked on them since.";

function DoubtForm({ opened, trip }: Pick<TripPanelProps, "trip"> & { opened: Opened }) {
  const { finish } = useOperations();
  const formId = useId();
  const settle = useAction(api.crm.tripPassportActions.settlePassport);
  const notPassport = useMutation(api.crm.tripPassports.markNotPassport);
  const takeBack = useMutation(api.crm.tripPassports.undo);
  const notForThisTrip = useMutation(api.crm.tripPassports.notForThisTrip);
  const { confirm } = usePortalConfirm();
  const toast = usePortalToast();
  const waiting = useQuery(api.crm.tripPassports.listWaiting, { jobCardId: trip.jobCardId });
  const [first] = useState(() => ({
    draft: draftOf(opened.fields),
    givenNames: opened.givenNames,
    surname: opened.surname,
    // With somebody of this name on the trip, a person has to say which it is, and with groups that
    // the address does not choose from, which group.
    whose:
      opened.candidates.length > 0 || (opened.travelBatches.length > 0 && !trip.travelBatchId)
        ? ""
        : `new:${trip.travelBatchId ?? ""}`,
  }));
  const [typed, setTyped] = useState(first);
  const guest = personName(`${typed.givenNames} ${typed.surname}`);
  const passport = guest ? `The passport of ${guest}` : "The passport";
  const save = useSave(passport);
  const pressed = useSayIfGone(passport);
  // What could not be read is marked, so nobody has to look for it.
  const blank = PASSPORT_FIELDS.filter(
    ({ name, required }) => required && !first.draft[name] && !typed.draft[name]
  ).map(({ name }) => name);
  const [differs, setDiffers] = useState<readonly string[]>([]);
  useReportUnsavedChanges(JSON.stringify(typed) !== JSON.stringify(first));

  const undo = async (revision: number) => {
    const answer = await takeBack({ fileId: opened.id, revision });
    if (answer.travellerKept) {
      toast.success(KEPT_WITHOUT);
    }
    return answer;
  };
  const goOn = (message: string, revision?: number) => {
    const next = waiting?.passports.find(({ id }) => id !== opened.id);
    // After the last one the passports of the trip show, all settled.
    finish({
      message,
      next: next ? tripThing("doubt", trip, next.id) : tripThing("passports", trip),
      undo: revision === undefined ? undefined : () => undo(revision),
      undoneTo: tripThing("doubt", trip, opened.id),
    });
  };
  const send = async (replaceDiffering: boolean) => {
    const sayIfGone = pressed();
    let question: readonly string[] = [];
    let message = "";
    let revision: number | undefined;
    const isSaved = await save.run(async () => {
      const [kind, travelBatchId] = typed.whose.split(":");
      const answer = await settle({
        fields: fieldsOf(typed.draft),
        fileId: opened.id,
        givenNames: typed.givenNames,
        replaceDiffering,
        revision: opened.revision,
        surname: typed.surname,
        target:
          kind === "new"
            ? { kind: "new", travelBatchId: travelBatchId || undefined }
            : { kind: "existing", travellerId: typed.whose },
      });
      if (answer.status === "needs_answer") {
        question = answer.differs;
      } else {
        ({ revision } = answer);
        message = answer.notCheckedBecause
          ? `Saved. ${answer.notCheckedBecause}`
          : `${personName(`${typed.givenNames} ${typed.surname}`)} is on the trip, and compared.`;
      }
    });
    if (isSaved && question.length > 0) {
      setDiffers(question);
      sayIfGone(
        `It was not saved. This person has another ${question.map(fieldLabel).join(", ")} already. Open the passport again to say which is right.`
      );
    } else if (isSaved) {
      goOn(message, revision);
    }
  };
  const remove = async () => {
    let revision: number | undefined;
    const isOff = await save.run(async () => {
      ({ revision } = await notPassport({ fileId: opened.id, revision: opened.revision }));
    });
    if (isOff) {
      goOn("Taken off the list as not a passport.", revision);
    }
  };
  const sendAway = async () => {
    const agreed = await confirm({
      confirmLabel: "Delete it",
      danger: true,
      message:
        "The CRM's copy and the file in Google Drive are deleted, with everything read from it. This cannot be undone.",
      title: "Is this passport not for this trip?",
    });
    if (!agreed) {
      return;
    }
    let message = "";
    const isGone = await save.run(async () => {
      const { travellerKept } = await notForThisTrip({
        fileId: opened.id,
        revision: opened.revision,
      });
      message = travellerKept
        ? "The passport is deleted. The person stays on the trip, without it."
        : "The passport is deleted.";
    });
    if (isGone) {
      goOn(message);
    }
  };
  const saveLabel = typed.whose.startsWith("new") ? "Save and add" : "Save";
  const saveWords = save.busy ? "Saving…" : saveLabel;
  const problems = () => ({
    ...dateProblems(typed.draft, first.draft, false),
    whose: typed.whose ? "" : "Choose who this is.",
  });
  return (
    <PortalForm
      autoComplete="off"
      className="ops-form"
      onSubmit={(event) => {
        event.preventDefault();
        return send(false);
      }}
      problems={problems}
      saving={save.busy}
    >
      <div className="ops-form-fields">
        <h3 className="ops-panel-say">
          {personName([opened.givenNames, opened.surname].filter(Boolean).join(" ")) ||
            "No name was read"}
        </h3>
        <p className="ops-doubt">{opened.reason}</p>
        <div className="ops-grid">
          <WhoseField
            onChange={(whose) => {
              setTyped({ ...typed, whose });
              setDiffers([]);
            }}
            opened={opened}
            trip={trip}
            value={typed.whose}
          />
          <Input
            fieldKey="surname"
            label="Surname"
            onChange={(surname: string) => setTyped({ ...typed, surname })}
            value={typed.surname}
          />
          <Input
            fieldKey="givenNames"
            label="Given names"
            onChange={(givenNames: string) => setTyped({ ...typed, givenNames })}
            required
            value={typed.givenNames}
          />
          <PassportFieldInputs
            differing={[...opened.differingFields, ...blank]}
            draft={typed.draft}
            formId={formId}
            onChange={(name, value) =>
              setTyped((now) => ({ ...now, draft: { ...now.draft, [name]: value } }))
            }
            required={false}
            warnings={opened.warnings}
          />
        </div>
      </div>
      <footer className="ops-foot" data-foot-bar="true">
        <div className="basis-full empty:hidden">
          <Problem>{save.problem}</Problem>
          {differs.length > 0 ? (
            <p className="ops-doubt" role="alert">
              This person has another {differs.map(fieldLabel).join(", ")} already. Put the
              passport's in its place?
            </p>
          ) : null}
        </div>
        {differs.length > 0 ? (
          <>
            <Button disabled={save.busy} onClick={() => send(true)} type="button" variant="primary">
              Use this passport
            </Button>
            <Button onClick={() => setDiffers([])} type="button" variant="outline">
              Go back
            </Button>
          </>
        ) : (
          <>
            <Button disabled={save.busy} type="submit" variant="primary">
              {saveWords}
            </Button>
            <Button disabled={save.busy} onClick={remove} type="button" variant="outline">
              Not a passport
            </Button>
            <Button disabled={save.busy} onClick={sendAway} type="button" variant="outline">
              Not for this trip
            </Button>
          </>
        )}
      </footer>
    </PortalForm>
  );
}

/** One doubtful passport beside its picture. Opening it is recorded. */
export function DoubtPanel({ id, trip }: TripPanelProps) {
  const openWaiting = useMutation(api.crm.tripPassports.openWaiting);
  const getPicture = useAction(api.crm.tripPassportActions.getPicture);
  // SAFETY: The id comes from this area's own address; the server checks it and answers for a wrong one.
  const fileId = id as Id<"tripPassportFiles">;
  const picture = usePicture(() => getPicture({ of: { fileId, kind: "file" } }), true);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [problem, setProblem] = useState("");
  const [round, setRound] = useState(0);
  const ask = useEffectEvent(() => openWaiting({ fileId }));
  // biome-ignore lint/correctness/useExhaustiveDependencies: Each round opens the passport again.
  useEffect(() => {
    let isOpen = true;
    ask().then(
      (answer) => isOpen && setOpened(answer),
      (error) =>
        isOpen &&
        setProblem(mapMutationError(error, "This passport could not be opened. Try again."))
    );
    return () => {
      isOpen = false;
    };
  }, [round]);
  const openAgain = () => {
    setProblem("");
    setRound(round + 1);
  };
  return (
    <div className="ops-split">
      <PassportCheckScanPane onFail={picture.fail} onRetry={picture.load} scan={picture.scan} />
      {opened ? <DoubtForm key={opened.revision} opened={opened} trip={trip} /> : null}
      {problem ? (
        <div className="ops-panel-body">
          <Problem>{problem}</Problem>
          <Button className="mt-4" onClick={openAgain} type="button" variant="outline">
            Try again
          </Button>
        </div>
      ) : null}
      {opened || problem ? null : (
        <PanelMessage busy>
          Opening the passport{groupName(trip) ? " of the group" : ""}…
        </PanelMessage>
      )}
    </div>
  );
}
