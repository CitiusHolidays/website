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
import { ConvexError } from "convex/values";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { useReportUnsavedChanges } from "@/components/portal/PortalUnsavedChanges";
import { Button } from "@/components/ui/application-button";
import { mapMutationError } from "@/lib/portal/runMutation";
import {
  type Departure,
  datesThing,
  endingWhy,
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

/** Opens the passport once, which is recorded, and again when it changed or a save gave no answer. */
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
      const next = openedOf(await openCheck({ travellerId }));
      setOpened(next);
      return next;
    } catch (error) {
      setProblem(openProblem(error));
      return null;
    }
  };
  return { open, opened, problem };
}

/** Who comes after this person in the list as it stood when they were opened, and how many are left. */
function useNextPerson(trip: Departure, personId: string) {
  const { wrong: people } = passportDatePeople(trip);
  const [order] = useState(() => people.map(({ id }) => String(id)));
  const others = people.filter(({ id }) => id !== personId);
  const after = new Set(order.slice(order.indexOf(personId) + 1));
  return { left: others.length, next: others.find(({ id }) => after.has(id)) ?? others[0] };
}

const inWords = (day: string) => (isCalendarDate(day) ? fullDay(day) : day || "not known");
const savedWords = ({ expiryDate, issueDate }: PassportDatePair) =>
  `issued ${inWords(issueDate)}, ends ${inWords(expiryDate)}`;

const NEWER_NOT_READ =
  "This passport changed meanwhile, and the new dates could not be read. Wait a moment, then save again.";
const NOT_SAVED_YET = "No clear answer came back. These dates are not saved yet. Save them again.";
const NOBODY_KNOWS =
  "No clear answer came back. Nobody can say yet whether these dates were saved. Wait a moment, then save again.";

/** What came of a save. `unknown`: the line dropped or the server broke off, so it may be saved. */
type Outcome = { kind: "refused"; words: string } | { kind: "saved" | "stale" | "unknown" };
async function outcomeOf(save: () => Promise<object>): Promise<Outcome> {
  try {
    await save();
    return { kind: "saved" };
  } catch (error) {
    if (!(error instanceof ConvexError)) {
      return { kind: "unknown" };
    }
    const words = mapMutationError(error, "The dates were not saved. Try again.");
    return changedWhileOpen(words) ? { kind: "stale" } : { kind: "refused", words };
  }
}

/** Why the dates stand here still. `isRead`: what is saved now was read again after the save. */
function wordsFor(outcome: Outcome, isRead: boolean) {
  if (outcome.kind === "refused") {
    return outcome.words;
  }
  if (outcome.kind === "stale") {
    return NEWER_NOT_READ;
  }
  return isRead ? NOT_SAVED_YET : NOBODY_KNOWS;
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
  onDone: (done: Done) => void;
  /** Answers what is saved now, or null when it could not be read. */
  open: () => Promise<Opened | null>;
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
      ? { expiryDate: "These dates are saved already. Type the ones on the passport." }
      : { ...found };
  };
  const send = async () => {
    if (isSaving) {
      return;
    }
    setSave({ isSaving: true, refusal: "" });
    const outcome = await outcomeOf(() => saveDates({ ...draft, revision, travellerId: personId }));
    const isOpen = outcome.kind === "stale" || outcome.kind === "unknown";
    const now = isOpen ? await open() : null;
    const isSaved =
      outcome.kind === "saved" ||
      (now?.dates.expiryDate === draft.expiryDate && now.dates.issueDate === draft.issueDate);
    const hasNewer = !isSaved && now !== null && now.revision !== revision;
    setHasClash(hasNewer);
    setSave({
      isSaving: false,
      refusal: isSaved || hasNewer ? "" : wordsFor(outcome, now !== null),
    });
    if (isSaved) {
      setSeen(draft);
      onDone({ expiryDate: draft.expiryDate, words: `${name} is saved.` });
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
                onDone({
                  expiryDate: dates.expiryDate,
                  words: `The dates of ${name} stay as your colleague saved them.`,
                });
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

interface Done {
  /** The day the passport ends now. */
  expiryDate: string;
  words: string;
}

/**
 * After a save: the day it ends now, so that a slip is seen, and the next person one press away with
 * the keyboard on that button. Who has to ask for a new passport all the same is told so.
 */
function DatesDone({
  done: { expiryDate, words },
  personId,
  trip,
}: {
  done: Done;
  personId: string;
  trip: Departure;
}) {
  const { finish, today } = useOperations();
  const { left, next } = useNextPerson(trip, personId);
  const still = passportDatePeople(trip).ending.filter(({ id }) => id === personId);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.querySelector("button")?.focus(), []);
  return (
    <PanelBody
      title={words}
      why={`The passport ${expiryDate < today ? "ended" : "ends"} on ${fullDay(expiryDate)}.${still.length > 0 ? ` ${endingWhy(still, 1)}` : ""}`}
    >
      <p className="ops-why">{next ? `${left} left.` : "No passport dates look wrong any more."}</p>
      <div className="ops-do" ref={boxRef}>
        {next ? (
          <Button
            onClick={() => finish({ next: datesThing(trip, next.id) })}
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
export function PassportDates({ personId, trip }: { personId: string; trip: Departure }) {
  const { open: openThing } = useOperations();
  const { open, opened, problem } = useOpenedDates(personId);
  const [done, setDone] = useState<Done | null>(null);
  if (done) {
    return <DatesDone done={done} personId={personId} trip={trip} />;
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
