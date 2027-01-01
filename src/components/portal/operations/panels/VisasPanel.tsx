"use client";

import { api } from "@convex/_generated/api";
import { useMutation } from "convex/react";
import { Button } from "@/components/ui/application-button";
import { personName, plural, type TripMark, tripSteps, tripThing } from "@/lib/portal/tripNeeds";
import { GhostRows } from "../GhostRows";
import { type OnStep, partsInTurn } from "../inTurn";
import { ManyNotice } from "../ManyNotice";
import { noteManyChange, type OnReached } from "../manyChange";
import { useOperations } from "../operationsContext";
import { visaFullWord, visaWord } from "../people/peopleWords";
import { useAskMany } from "../useAskMany";
import { useStaffId } from "../useStaffId";
import { isGoing, type Person, useTripPeople } from "../useTrip";
import {
  PanelBody,
  Problem,
  Progress,
  type TripPanelProps,
  useSave,
  useShownPart,
} from "./panelParts";

const AT_ONCE = 50;

/** One status for many people, a part at a time, since the server takes fifty. */
export function useSetVisas() {
  const setMany = useMutation(api.crm.visa.setMany);
  return (
    travellerIds: readonly string[],
    status: Parameters<typeof setMany>[0]["status"],
    press?: string,
    onStep?: OnStep,
    onReached?: OnReached
  ) =>
    partsInTurn(
      travellerIds,
      AT_ONCE,
      async (part) => {
        const { changedIds } = await setMany({ press, status, travellerIds: part });
        onReached?.(changedIds);
      },
      onStep
    );
}

function PeopleLines({
  onGranted,
  people,
  title,
  trip,
}: {
  onGranted?: (person: Person) => void;
  people: readonly Person[];
  title: string;
} & Pick<TripPanelProps, "trip">) {
  const { open } = useOperations();
  const { more, part } = useShownPart(people);
  if (people.length === 0) {
    return null;
  }
  return (
    <section>
      <h4 className="ops-sub">
        {title}, {people.length}
      </h4>
      <ul className="ops-names">
        {part.map((person) => (
          <li key={person.id}>
            <Button
              className="ops-name"
              onClick={() => open(tripThing("person", trip, person.id))}
              type="button"
            >
              {personName(person.fullName)}
            </Button>
            {onGranted ? (
              <Button
                aria-label={`Granted, ${personName(person.fullName)}`}
                onClick={() => onGranted(person)}
                type="button"
                variant="small"
              >
                Granted
              </Button>
            ) : (
              <span className="ops-small">
                {visaWord(person.visaStatus) === "Getting ready"
                  ? visaFullWord(person.visaStatus)
                  : ""}
              </span>
            )}
          </li>
        ))}
      </ul>
      {more}
    </section>
  );
}

function whyWords(mark: TripMark | undefined, waiting: number, toApply: number) {
  if (toApply > 0 && mark === "act") {
    return "The visa sheet is filled in from the passports. Send it to the agent, then say so here.";
  }
  return waiting > 0 ? "Nothing to do until the agent answers." : "";
}

export function VisasPanel({ trip }: TripPanelProps) {
  const { finish, open, reader } = useOperations();
  const { isComplete, people } = useTripPeople(trip.jobCardId, trip.travelBatchId);
  const setVisas = useSetVisas();
  const save = useSave();
  const ask = useAskMany();
  const staffId = useStaffId();
  const step = tripSteps(trip, reader).find(({ kind }) => kind === "visas");
  const needing = (isComplete ? people : []).filter(
    (person) => isGoing(person) && person.visaRequired
  );
  const having = (...words: string[]) => {
    const wanted = new Set(words);
    return needing.filter(({ visaStatus }) => wanted.has(visaWord(visaStatus)));
  };
  const toApply = having("Not started", "Getting ready");
  const waiting = having("Applied");
  const all = async (
    list: readonly Person[],
    status: "Approved" | "Submitted",
    message: string
  ) => {
    const ids = list.map(({ id }) => id);
    const visas = plural(list.length, "visa", "visas");
    const isAsking = status === "Submitted";
    const agreed = await ask(list.length, {
      confirmLabel: isAsking ? "All applied for" : "All granted",
      message: isAsking
        ? `The CRM then says that ${visas} are with the agent. You can take it back here.`
        : `The CRM then says that ${visas} are granted. You can take it back here.`,
      title: isAsking ? `${visas} applied for?` : `${visas} granted?`,
    });
    if (
      agreed &&
      (await save.run((onStep) =>
        noteManyChange(
          {
            by: staffId,
            field: "visaStatus",
            label: `Visa: ${visaFullWord(status)}`,
            people: ids,
            value: status,
          },
          (press, onReached) => setVisas(ids, status, press, onStep, onReached)
        )
      ))
    ) {
      finish({ message });
    }
  };
  if (isComplete && people.length > 0 && needing.length === 0) {
    return <PanelBody title="No visa needed" why="Nobody has to apply." />;
  }
  return (
    <PanelBody
      title={step?.text ?? "Visas"}
      why={whyWords(step?.mark, waiting.length, toApply.length)}
    >
      <ManyNotice isWhole={isComplete} people={people} />
      <Problem>{save.problem}</Problem>
      <Progress save={save} />
      <div className="ops-do">
        {toApply.length > 0 ? (
          <>
            <Button
              disabled={save.busy || !isComplete}
              onClick={() => all(toApply, "Submitted", `${toApply.length} visas are applied for.`)}
              type="button"
              variant="primary"
            >
              All applied for
            </Button>
            <Button onClick={() => open(tripThing("sheets", trip))} type="button" variant="outline">
              Get the visa sheet
            </Button>
          </>
        ) : null}
        {toApply.length === 0 && waiting.length > 0 ? (
          <Button
            disabled={save.busy || !isComplete}
            onClick={() => all(waiting, "Approved", `${waiting.length} visas are granted.`)}
            type="button"
            variant="primary"
          >
            All granted
          </Button>
        ) : null}
      </div>
      {/* The headings below say how many, so they wait until everybody is here. */}
      {isComplete ? null : <GhostRows />}
      <PeopleLines people={having("Refused")} title="Refused" trip={trip} />
      <PeopleLines
        onGranted={(person) => save.run(() => setVisas([person.id], "Approved"))}
        people={waiting}
        title="Not back yet"
        trip={trip}
      />
      <PeopleLines people={toApply} title="To apply for" trip={trip} />
      <PeopleLines people={having("Granted")} title="Granted" trip={trip} />
    </PanelBody>
  );
}
