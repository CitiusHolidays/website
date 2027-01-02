"use client";

import { api } from "@convex/_generated/api";
import { NOT_ONLY_DATES } from "@convex/crm/lib/passportCheckRules";
import {
  isSameNumber,
  looksWrong,
  type NewPassport,
  newPassportOverNewerProblems,
  newPassportProblems,
  passportDatesProblems,
  typedPassport,
} from "@convex/crm/lib/passportDates";
import { isCalendarDate } from "@convex/crm/referenceTimePolicy";
import { useAction, useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { ConvexError } from "convex/values";
import { type KeyboardEvent, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { PortalForm } from "@/components/portal/PortalForm";
import { Input } from "@/components/portal/PortalModalForm";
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
  /** When its holder was born, which was before any passport was issued. */
  dateOfBirth: string | undefined;
  isReadable: boolean;
  name: string;
  revision: number;
  /** The number and the two dates as they are saved. */
  saved: NewPassport;
}

const openedOf = ({
  canDecide,
  detailsUnreadable,
  fields,
  fullName,
  revision,
}: FunctionReturnType<typeof api.crm.passportCheck.openPassportCheck>): Opened => ({
  canDecide,
  dateOfBirth: fields.dateOfBirth,
  isReadable: !detailsUnreadable && revision > 0,
  name: personName(fullName),
  revision,
  saved: {
    expiryDate: fields.expiryDate ?? "",
    issueDate: fields.issueDate ?? "",
    number: fields.number ?? "",
  },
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
const savedWords = ({ expiryDate, issueDate }: NewPassport) =>
  `issued ${inWords(issueDate)}, ends ${inWords(expiryDate)}`;

/** What is said of the two dates, and of a new passport, where the words differ. */
const WORDS = {
  dates: {
    lead: "Type the two dates as the passport prints them. Nothing else changes.",
    nobodyKnows:
      "No clear answer came back. Nobody can say yet whether these dates were saved. Wait a moment, then save again.",
    notRead:
      "This passport changed meanwhile, and the new dates could not be read. Wait a moment, then save again.",
    notSaved: "The dates were not saved. Try again.",
    notSure:
      "No clear answer came back. These dates may not be saved yet. Wait a moment, then save them again.",
    save: "Save the dates",
  },
  passport: {
    lead: "Type the number and the two dates of the new passport. They take the place of the old ones, and the check then asks for the place of issue again.",
    nobodyKnows:
      "No clear answer came back. Nobody can say yet whether the new passport was saved. Wait a moment, then save again.",
    notRead:
      "This passport changed meanwhile, and the new details could not be read. Wait a moment, then save again.",
    notSaved: "The new passport was not saved. Try again.",
    notSure:
      "No clear answer came back. The new passport may not be saved yet. Wait a moment, then save it again.",
    save: "Save the new passport",
  },
} as const;
type Words = (typeof WORDS)[keyof typeof WORDS];

/**
 * What came of a save. `unknown`: the line dropped or the server broke off, so it may be saved, or may be
 * in a moment. `unreadable`: nothing can be saved beside the details there are.
 */
type Outcome =
  | { kind: "refused"; words: string }
  | { kind: "saved" | "stale" | "unknown" | "unreadable" };
async function outcomeOf(
  save: () => Promise<{ duplicateOf: string } | { revision: number }>,
  { notSaved }: Words
): Promise<Outcome> {
  try {
    const answer = await save();
    return "duplicateOf" in answer
      ? {
          kind: "refused",
          words: `${personName(answer.duplicateOf)} on this trip has the same passport number. Correct one of them first. Nothing was saved.`,
        }
      : { kind: "saved" };
  } catch (error) {
    if (!(error instanceof ConvexError)) {
      return { kind: "unknown" };
    }
    const words = mapMutationError(error, notSaved);
    if (words.includes(NOT_ONLY_DATES)) {
      return { kind: "unreadable" };
    }
    return changedWhileOpen(words) ? { kind: "stale" } : { kind: "refused", words };
  }
}

/** Why what was typed stands here still. `isRead`: what is saved now was read again after the save. */
function wordsFor(outcome: Outcome, isRead: boolean, words: Words) {
  if (outcome.kind === "refused") {
    return outcome.words;
  }
  if (outcome.kind === "stale") {
    return words.notRead;
  }
  return isRead ? words.notSure : words.nobodyKnows;
}

const NOTHING_TYPED: NewPassport = { expiryDate: "", issueDate: "", number: "" };
const FIELDS = ["number", "issueDate", "expiryDate"] as const;
const isSameText = (left: NewPassport, right: NewPassport) =>
  FIELDS.every((field) => left[field] === right[field]);
/** Whether this is saved, however its number is spaced. */
const isSavedAs = (saved: NewPassport, typed: NewPassport) =>
  saved.expiryDate === typed.expiryDate &&
  saved.issueDate === typed.issueDate &&
  isSameNumber(saved.number, typed.number);

/** A field in focus would open the keyboard of a phone over what the panel says. */
const isTouchScreen = () => window.matchMedia("(pointer: coarse)").matches;

/** The keyboard starts in this field, and what is typed takes the place of what stands there. */
function useFieldInFocus(id: string) {
  useEffect(() => {
    const field = document.getElementById(id);
    if (field instanceof HTMLInputElement && !isTouchScreen()) {
      field.focus();
      field.select();
    }
  }, [id]);
}

/** Enter in a date saves, so that the next passport needs no mouse. The field reads its Enter first. */
function saveOnEnter(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key !== "Enter" || event.repeat || !(event.target instanceof HTMLInputElement)) {
    return;
  }
  const form = event.currentTarget;
  event.preventDefault();
  setTimeout(() => form.requestSubmit());
}

function problemsOfDates(draft: NewPassport, saved: NewPassport, today: string) {
  const found = passportDatesProblems(draft, saved, today);
  const isSame = draft.expiryDate === saved.expiryDate && draft.issueDate === saved.issueDate;
  return isSame && !found.expiryDate && !found.issueDate
    ? { expiryDate: "These dates are saved already. Type the ones on the passport." }
    : { ...found };
}

/** What a save led to, by its answer and by what was read again after it. */
function standOf(
  outcome: Outcome,
  now: Opened | null,
  { isNew, revision, typed }: { isNew: boolean; revision: number; typed: NewPassport }
) {
  // Two dates are saved also where a colleague changed the number beside them.
  const mine = isNew || !now ? typed : { ...typed, number: now.saved.number };
  const isSaved = outcome.kind === "saved" || (now !== null && isSavedAs(now.saved, mine));
  return { hasNewer: !isSaved && now !== null && now.revision !== revision, isSaved };
}

/** What a colleague saved meanwhile. The person decides whose stays. */
function NewerDetails({
  isNew,
  onKeep,
  saved,
}: {
  isNew: boolean;
  onKeep: () => void;
  saved: NewPassport;
}) {
  return (
    <p className="ops-doubt" role="alert">
      A colleague changed this passport meanwhile. Saved now:{" "}
      {isNew ? `number ${saved.number || "not known"}, ` : ""}
      {savedWords(saved)}. What you typed is still here, and saving puts it in the place of theirs.{" "}
      <Button className="ops-link" onClick={onKeep} type="button">
        Keep theirs
      </Button>
    </p>
  );
}

/** What is saved and what is typed, and what saving leads to. */
function DatesForm({
  isNew,
  onDone,
  onUnreadable,
  open,
  opened,
  personId,
  trip,
}: {
  /** A new passport, with its number: the fields start empty. */
  isNew: boolean;
  onDone: (done: Done) => void;
  onUnreadable: () => void;
  /** Answers what is saved now, or null when it could not be read. */
  open: () => Promise<Opened | null>;
  opened: Opened;
  personId: string;
  trip: Departure;
}) {
  const { open: openThing, today } = useOperations();
  const saveDates = useAction(api.crm.passportCheckActions.savePassportDates);
  const saveNew = useAction(api.crm.passportCheckActions.saveNewPassport);
  const formId = useId();
  const words = isNew ? WORDS.passport : WORDS.dates;
  const { dateOfBirth, name, revision, saved } = opened;
  const [draft, setDraft] = useState(isNew ? NOTHING_TYPED : saved);
  /** What was on screen when somebody began to type. A colleague's newer dates do not change it. */
  const [seen, setSeen] = useState(draft);
  const [hasClash, setHasClash] = useState(false);
  /** The number the new passport takes the place of. What a colleague saves meanwhile does not change it. */
  const [oldNumber] = useState(saved.number);
  const [{ isSaving, refusal }, setSave] = useState({ isSaving: false, refusal: "" });
  useReportUnsavedChanges(!isSameText(draft, seen));
  useFieldInFocus(`${formId}-${isNew ? "number" : "expiryDate"}`);
  const set = (field: keyof NewPassport) => (value: string) =>
    isSaving ? undefined : setDraft((now) => ({ ...now, [field]: value }));
  const problems = () =>
    isNew
      ? {
          ...(hasClash
            ? newPassportOverNewerProblems(draft, { ...saved, dateOfBirth }, oldNumber, today)
            : newPassportProblems(draft, { dateOfBirth, number: saved.number }, today)),
        }
      : problemsOfDates(draft, saved, today);
  const send = async () => {
    if (isSaving) {
      return;
    }
    setSave({ isSaving: true, refusal: "" });
    const typed = isNew ? typedPassport(draft) : { ...draft, number: saved.number };
    const { expiryDate, issueDate, number } = typed;
    const about = { expiryDate, issueDate, revision, travellerId: personId };
    // A colleague saved this very passport with another date: what else they saved of it stays.
    const isSamePassport = hasClash && isSameNumber(saved.number, number);
    const outcome = await outcomeOf(
      () =>
        isNew && !isSamePassport
          ? saveNew({ ...about, number, overNewer: hasClash })
          : saveDates(about),
      words
    );
    if (outcome.kind === "unreadable") {
      onUnreadable();
      return;
    }
    const isOpen = outcome.kind === "stale" || outcome.kind === "unknown";
    const now = isOpen ? await open() : null;
    const { hasNewer, isSaved } = standOf(outcome, now, { isNew, revision, typed });
    // Once read it stays read, also when the line drops at the next save.
    setHasClash((was) => was || hasNewer);
    setSave({
      isSaving: false,
      refusal: isSaved || hasNewer ? "" : wordsFor(outcome, now !== null, words),
    });
    if (isSaved) {
      setSeen(draft);
      onDone({
        expiryDate,
        isNew,
        words: isNew ? `The new passport of ${name} is saved.` : `${name} is saved.`,
      });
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
        return send();
      }}
      problems={problems}
      saving={isSaving}
    >
      <div className="ops-form-fields">
        <h3 className="ops-panel-say">{name}</h3>
        <p className="ops-why">
          {words.lead}{" "}
          <Button
            className="ops-link"
            onClick={() => openThing(tripThing("person", trip, personId))}
            type="button"
          >
            Open the person
          </Button>
        </p>
        {hasClash ? (
          <NewerDetails
            isNew={isNew}
            onKeep={() => {
              setDraft(saved);
              setSeen(saved);
              onDone({
                expiryDate: saved.expiryDate,
                isNew: false,
                words: isNew
                  ? `The passport of ${name} stays as your colleague saved it.`
                  : `The dates of ${name} stay as your colleague saved them.`,
              });
            }}
            saved={saved}
          />
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          {isNew ? (
            <Input
              autoComplete="off"
              className="col-span-full"
              fieldKey="number"
              id={`${formId}-number`}
              label="Passport number"
              maxLength={80}
              onChange={set("number")}
              spellCheck={false}
              value={draft.number}
            />
          ) : null}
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
          {isSaving ? "Saving…" : words.save}
        </Button>
      </footer>
    </PortalForm>
  );
}

interface Done {
  /** The day the passport ends now. */
  expiryDate: string;
  /** A new passport was saved, and waits to be compared. */
  isNew: boolean;
  words: string;
}

/**
 * After a save: the day it ends now, so that a slip is seen, and the next person one press away with
 * the keyboard on that button. Who has to ask for a new passport all the same is told so.
 */
function DatesDone({
  done: { expiryDate, isNew, words },
  isForPerson,
  onChange,
  personId,
  problem,
  trip,
}: {
  done: Done;
  /** It was about this person alone, and not about a list of wrong dates. */
  isForPerson: boolean;
  /** Opens the dates again, as they are saved. */
  onChange: () => void;
  personId: string;
  /** Why they did not open again. */
  problem: string;
  trip: Departure;
}) {
  const { finish, today } = useOperations();
  const { left, next } = useNextPerson(trip, personId);
  const still = passportDatePeople(trip).ending.filter(({ id }) => id === personId);
  const boxRef = useRef<HTMLDivElement>(null);
  useEffect(() => boxRef.current?.querySelector("button")?.focus(), []);
  let after = next ? `${left} left.` : "No passport dates look wrong any more.";
  if (isForPerson) {
    after = isNew
      ? "It waits to be compared. Add its picture on the person. One that is there already is of the old passport."
      : "";
  }
  return (
    <PanelBody
      title={words}
      why={`The passport ${expiryDate < today ? "ended" : "ends"} on ${fullDay(expiryDate)}.${still.length > 0 ? ` ${endingWhy(still, 1)}` : ""}`}
    >
      <p className="ops-why">{after}</p>
      <div className="ops-do" ref={boxRef}>
        {isForPerson ? (
          <Button
            onClick={() => finish({ next: tripThing("person", trip, personId) })}
            type="button"
            variant="outline"
          >
            Open the person
          </Button>
        ) : null}
        {!isForPerson && next ? (
          <Button
            onClick={() => finish({ next: datesThing(trip, next.id) })}
            type="button"
            variant="outline"
          >
            Next: {personName(next.fullName)}
          </Button>
        ) : null}
        {isForPerson || next ? null : (
          <Button onClick={() => finish()} type="button" variant="outline">
            Back to the trip
          </Button>
        )}
        <Button onClick={onChange} type="button" variant="outline">
          Change
        </Button>
      </div>
      <Problem>{problem}</Problem>
    </PanelBody>
  );
}

/** Nothing can be changed beside details that nobody can read, so saving again leads nowhere. */
function UnreadableDetails({ onOpen, title }: { onOpen: () => void; title: string }) {
  return (
    <PanelBody
      title={title}
      why="The saved details of this passport cannot be read, so its dates cannot be changed alone. Open the whole passport check and type the details there."
    >
      <Button className="mt-4" onClick={onOpen} type="button" variant="outline">
        Open the passport check
      </Button>
    </PanelBody>
  );
}

/**
 * The issue date and the expiry date of one person, and nothing else of their passport; or with `isNew`
 * the number and the dates of the passport that takes its place.
 */
export function PassportDates({
  isNew = false,
  personId,
  trip,
}: {
  isNew?: boolean;
  personId: string;
  trip: Departure;
}) {
  const { finish } = useOperations();
  const { open, opened, problem } = useOpenedDates(personId);
  const [done, setDone] = useState<Done | null>(null);
  const [isUnreadable, setUnreadable] = useState(false);
  /** After a save only the dates are changed: the passport itself is the new one by then. */
  const [isChange, setChange] = useState(false);
  if (done) {
    return (
      <DatesDone
        done={done}
        isForPerson={isNew}
        onChange={async () => {
          if (await open()) {
            setChange(true);
            setDone(null);
          }
        }}
        personId={personId}
        problem={problem}
        trip={trip}
      />
    );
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
      <PanelMessage busy>{isNew ? "Opening the passport…" : "Opening the dates…"}</PanelMessage>
    );
  }
  if (!opened.canDecide) {
    return (
      <PanelBody title={opened.name} why="You can look at this passport, but not change it." />
    );
  }
  if (isUnreadable || !opened.isReadable) {
    return (
      <UnreadableDetails
        onOpen={() => finish({ next: tripThing("compare", trip, personId) })}
        title={opened.name}
      />
    );
  }
  return (
    <DatesForm
      isNew={isNew && !isChange}
      onDone={setDone}
      onUnreadable={() => setUnreadable(true)}
      open={open}
      opened={opened}
      personId={personId}
      trip={trip}
    />
  );
}
