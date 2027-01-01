"use client";

import { useState } from "react";
import { Button } from "@/components/ui/application-button";
import {
  personName,
  plural,
  type TripMark,
  tripName,
  tripSteps,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { GhostRows } from "../GhostRows";
import { ManyNotice } from "../ManyNotice";
import { noteManyChange } from "../manyChange";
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
  useSayIfGone,
  useShownPart,
} from "./panelParts";
import { useSetVisas, visasSeen } from "./useSetVisas";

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

const NAMED = 5;
/** Says who kept the status that somebody else gave them. Empty for nobody. */
function stayedWords(people: readonly string[]) {
  if (people.length === 0) {
    return "";
  }
  const names = people.slice(0, NAMED).join(", ");
  const more = people.length > NAMED ? ` and ${people.length - NAMED} more` : "";
  return `Someone else changed ${plural(people.length, "visa", "visas")} meanwhile, so ${people.length === 1 ? "it stays" : "they stay"} as ${people.length === 1 ? "it is" : "they are"}: ${names}${more}.`;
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
  const name = `The visas of ${tripName(trip)}`;
  const save = useSave(name);
  const pressed = useSayIfGone(name);
  const [stayed, setStayed] = useState("");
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
  /** Whoever got another status since this screen showed them keeps it, and is named. */
  const give = async (
    list: readonly Person[],
    status: "Approved" | "Submitted",
    how: Parameters<typeof setVisas>[2] = {}
  ) => {
    const sayIfGone = pressed();
    const left = await setVisas(
      list.map(({ id }) => id),
      status,
      { ...how, seen: visasSeen(list) }
    );
    const statusOf = new Map(left.map((one) => [one.travellerId, one.status]));
    const words = stayedWords(
      list.flatMap(({ fullName, id }) => {
        const now = statusOf.get(id);
        return now ? [`${personName(fullName)} (${visaFullWord(now)})`] : [];
      })
    );
    setStayed(words);
    sayIfGone(words);
    return words;
  };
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
    if (!agreed) {
      return;
    }
    let words = "";
    const isSaved = await save.run((onStep) =>
      noteManyChange(
        {
          by: staffId,
          field: "visaStatus",
          label: `Visa: ${visaFullWord(status)}`,
          people: ids,
          value: status,
        },
        async (press, onReached) => {
          words = await give(list, status, { onReached, onStep, press });
        }
      )
    );
    // With somebody left as they are, the panel stays and says who.
    if (isSaved && !words) {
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
      <Problem>{save.problem || stayed}</Problem>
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
        onGranted={(person) => save.run(() => give([person], "Approved"))}
        people={waiting}
        title="Not back yet"
        trip={trip}
      />
      <PeopleLines people={toApply} title="To apply for" trip={trip} />
      <PeopleLines people={having("Granted")} title="Granted" trip={trip} />
    </PanelBody>
  );
}
