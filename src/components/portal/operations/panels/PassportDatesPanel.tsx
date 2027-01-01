"use client";

import { api } from "@convex/_generated/api";
import {
  looksWrong,
  type PassportDatePair,
  passportDatesProblems,
} from "@convex/crm/lib/passportDates";
import { isCalendarDate } from "@convex/crm/referenceTimePolicy";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { mapMutationError } from "@/lib/portal/runMutation";
import {
  type DatesList,
  type Departure,
  datesThing,
  fullDay,
  passportDatePeople,
  personName,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { FullDateInput } from "../../workspace/operations/PassportCheckFields";
import {
  changedWhileOpen,
  openProblem,
} from "../../workspace/operations/passportCheckPresentation";
import { useOperations } from "../operationsContext";
import { PanelBody, PanelMessage, Problem } from "./panelParts";

interface Opened {
  canDecide: boolean;
  dates: PassportDatePair;
  isReadable: boolean;
  name: string;
  revision: number;
}

const openedOf = ({
  canDecide,
  detailsUnreadable,
  fields,
  fullName,
  revision,
}: FunctionReturnType<typeof api.crm.passportCheck.openPassportCheck>): Opened => ({
  canDecide,
  dates: { expiryDate: fields.expiryDate ?? "", issueDate: fields.issueDate ?? "" },
  isReadable: !detailsUnreadable && revision > 0,
  name: personName(fullName),
  revision,
});

/** Opens the passport once, which is recorded, and again only when a colleague changed it. */
function useOpenedDates(travellerId: string) {
  const openCheck = useMutation(api.crm.passportCheck.openPassportCheck);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [problem, setProblem] = useState("");
  const ask = useEffectEvent(() => openCheck({ travellerId }));
  const started = useRef(false);
  useEffect(() => {
    if (!started.current) {
      started.current = true;
      ask().then(
        (answer) => setOpened(openedOf(answer)),
        (error) => setProblem(openProblem(error))
      );
    }
  }, []);
  const open = async () => {
    setProblem("");
    try {
      setOpened(openedOf(await openCheck({ travellerId })));
      return true;
    } catch (error) {
      setProblem(openProblem(error));
      return false;
    }
  };
  return { open, opened, problem };
}

/** Who comes after this person in the list as it stood when they were opened, and how many are left. */
function useNextPerson(trip: Departure, list: DatesList, personId: string) {
  const { ending, wrong } = passportDatePeople(trip);
  const people = list === "wrong" ? wrong : ending;
  const [order] = useState(() => people.map(({ id }) => String(id)));
  const others = people.filter(({ id }) => id !== personId);
  const after = new Set(order.slice(order.indexOf(personId) + 1));
  return { left: others.length, next: others.find(({ id }) => after.has(id)) ?? others[0] };
}

const inWords = (day: string) => (isCalendarDate(day) ? fullDay(day) : day || "not known");
const savedWords = ({ expiryDate, issueDate }: PassportDatePair) =>
  `issued ${inWords(issueDate)}, ends ${inWords(expiryDate)}`;

const NEWER_NOT_READ =
  "A colleague changed this passport meanwhile, and the new dates could not be read. Nothing was saved. Wait a moment, then save again.";

/** What the server answers against a save, or an empty text when it is saved. */
async function refusalOf(save: () => Promise<object>) {
  try {
    await save();
    return "";
  } catch (error) {
    return mapMutationError(error, "The dates were not saved. Try again.");
  }
}

/** A field in focus would open the keyboard of a phone over what the panel says. */
const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/** Enter in a date saves, so that the next passport needs no mouse. The field reads its Enter first. */
function saveOnEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.repeat || !(event.target instanceof HTMLInputElement)) {
    return;
  }
  const form = event.currentTarget;
  event.preventDefault();
  setTimeout(() => form.requestSubmit());
}

/** The two dates as they are saved and as they are typed, and what saving them leads to. */
function DatesForm({
  onDone,
  open,
  opened,
  personId,
  trip,
}: {
  onDone: (words: string) => void;
  /** Answers whether the newer dates are here. */
  open: () => Promise<boolean>;
  opened: Opened;
  personId: string;
  trip: Departure;
}) {
  const { open: openThing, today } = useOperations();
  const saveDates = useAction(api.crm.passportCheckActions.savePassportDates);
  const formId = useId();
  const [draft, setDraft] = useState(opened.dates);
  /** What was on screen when somebody began to type. A colleague's newer dates do not change it. */
  const [seen, setSeen] = useState(opened.dates);
  const [hasClash, setHasClash] = useState(false);
  const [{ isSaving, refusal }, setSave] = useState({ isSaving: false, refusal: "" });
  const { dates, name, revision } = opened;
  const isTyped = draft.expiryDate !== seen.expiryDate || draft.issueDate !== seen.issueDate;
  useReportUnsavedChanges(isTyped);
  useEffect(() => {
    const field = document.getElementById(`${formId}-expiryDate`);
    if (field instanceof HTMLInputElement && !isTouchScreen()) {
      field.focus();
      // What is typed takes the place of the wrong day.
      field.select();
    }
  }, [formId]);
  const set = (field: keyof PassportDatePair) => (value: string) =>
    isSaving ? undefined : setDraft((now) => ({ ...now, [field]: value }));
  const problems = () => {
    const found = passportDatesProblems(draft, dates, today);
    const isSame = draft.expiryDate === dates.expiryDate && draft.issueDate === dates.issueDate;
    return isSame && !found.expiryDate && !found.issueDate
      ? { expiryDate: "This is saved already. Type the date on the new passport." }
      : { ...found };
  };
  const send = async () => {
    if (isSaving) {
      return;
    }
    setSave({ isSaving: true, refusal: "" });
    const problem = await refusalOf(() => saveDates({ ...draft, revision, travellerId: personId }));
    const isStale = changedWhileOpen(problem);
    const isNewer = isStale && (await open());
    if (isStale) {
      setHasClash(isNewer);
    }
    const stale = isNewer ? "" : NEWER_NOT_READ;
    setSave({ isSaving: false, refusal: isStale ? stale : problem });
    if (!problem) {
      setSeen(draft);
      onDone(`${name} is saved.`);
    }
  };
  const lines = (day: string) => (isCalendarDate(day) ? `${fullDay(day)}.` : "");
  return (
    <PortalForm
      autoComplete="off"
      className="ops-form"
      onKeyDown={saveOnEnter}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
      problems={problems}
    >
      <div className="ops-form-fields">
        <h3 className="ops-panel-say">{name}</h3>
        <p className="ops-why">
          Type the two dates as the passport prints them. Nothing else changes.{" "}
          <Button
            className="ops-link"
            onClick={() => openThing(tripThing("person", trip, personId))}
            type="button"
          >
            Open the person
          </Button>
        </p>
        {hasClash ? (
          <p className="ops-doubt" role="alert">
            A colleague changed this passport meanwhile. Saved now: {savedWords(dates)}. What you
            typed is still here, and saving puts it in the place of theirs.{" "}
            <Button
              className="ops-link"
              onClick={() => {
                setDraft(dates);
                setSeen(dates);
                onDone(`The dates of ${name} stay as your colleague saved them.`);
              }}
              type="button"
            >
              Keep theirs
            </Button>
          </p>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <FullDateInput
            fieldKey="issueDate"
            help={lines(draft.issueDate)}
            id={`${formId}-issueDate`}
            label="Issue date"
            onChange={set("issueDate")}
            value={draft.issueDate}
          />
          <FullDateInput
            fieldKey="expiryDate"
            help={`${lines(draft.expiryDate)}${looksWrong(draft, today) ? " This date looks wrong." : ""}`}
            id={`${formId}-expiryDate`}
            label="Expiry date"
            onChange={set("expiryDate")}
            value={draft.expiryDate}
          />
        </div>
      </div>
      <footer className="ops-foot" data-foot-bar="true">
        <div className="basis-full empty:hidden">
          <Problem>{refusal}</Problem>
        </div>
        <Button disabled={isSaving} type="submit" variant="primary">
          {isSaving ? "Saving…" : "Save the dates"}
        </Button>
      </footer>
    </PortalForm>
  );
}

const NONE_LEFT = {
  ending: "Nobody else has a passport that ends too early.",
  wrong: "No passport dates look wrong any more.",
} satisfies Record<DatesList, string>;

/** After a save: the next person is one press away, and the keyboard is on that button. */
function DatesDone({
  list,
  personId,
  trip,
  words,
}: {
  list: DatesList;
  personId: string;
  trip: Departure;
  words: string;
}) {
  const { finish } = useOperations();
  const { left, next } = useNextPerson(trip, list, personId);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.querySelector("button")?.focus(), []);
  return (
    <PanelBody title={words} why={next ? `${left} left.` : NONE_LEFT[list]}>
      <div className="ops-do" ref={boxRef}>
        {next ? (
          <Button
            onClick={() => finish({ next: datesThing(trip, list, next.id) })}
            type="button"
            variant="outline"
          >
            Next: {personName(next.fullName)}
          </Button>
        ) : (
          <Button onClick={() => finish()} type="button" variant="outline">
            Back to the trip
          </Button>
        )}
      </div>
    </PanelBody>
  );
}

/** The issue date and the expiry date of one person, and nothing else of their passport. */
export function PassportDates({
  list,
  personId,
  trip,
}: {
  list: DatesList;
  personId: string;
  trip: Departure;
}) {
  const { open: openThing } = useOperations();
  const { open, opened, problem } = useOpenedDates(personId);
  const [done, setDone] = useState("");
  if (done) {
    return <DatesDone list={list} personId={personId} trip={trip} words={done} />;
  }
  if (!opened) {
    return problem ? (
      <div className="ops-panel-body">
        <Problem>{problem}</Problem>
        <Button className="mt-4" onClick={open} type="button" variant="outline">
          Try again
        </Button>
      </div>
    ) : (
      <PanelMessage busy>Opening the dates…</PanelMessage>
    );
  }
  if (!opened.canDecide) {
    return (
      <PanelBody title={opened.name} why="You can look at this passport, but not change it." />
    );
  }
  if (!opened.isReadable) {
    return (
      <PanelBody
        title={opened.name}
        why="The saved details of this passport cannot be read, so its dates cannot be changed alone. Open the whole passport check and type the details there."
      >
        <Button
          className="mt-4"
          onClick={() => openThing(tripThing("compare", trip, personId))}
          type="button"
          variant="outline"
        >
          Open the passport check
        </Button>
      </PanelBody>
    );
  }
  return <DatesForm onDone={setDone} open={open} opened={opened} personId={personId} trip={trip} />;
}
