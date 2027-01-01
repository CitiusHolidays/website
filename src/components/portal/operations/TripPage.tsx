"use client";

import { ArrowLeft, FileSpreadsheet, Upload } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/application-button";
import {
  addDays,
  type Departure,
  dayRange,
  dueWords,
  fullDay,
  hasEnded,
  inDays,
  inOrder,
  isReady,
  mayAddPassports,
  mayReadPassports,
  peopleWords,
  plural,
  type TripNeed,
  type TripReader,
  tripExtras,
  tripHead,
  tripKey,
  tripName,
  tripSteps,
  tripThing,
  whoAddsPassports,
} from "@/lib/portal/tripNeeds";
import { CalmMessage, TripsLoading, useAllowedViews } from "./OperationsFrame";
import { useLastView, viewHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { PassportDrop, ReadingLine, UnsentFiles } from "./panels/PassportsPanel";
import { GroupChips, PeopleTable } from "./people/PeopleTable";
import { TripMark } from "./TripMark";
import { useSheets } from "./useSheetKinds";
import { isGoing, isInGroup, useTripGroups, useTripPeople } from "./useTrip";

const DAYS_KEPT = 90;

/** What the one main button says, on the first thing that needs a person. */
function verbOf({ count, kind, text }: TripNeed) {
  switch (kind) {
    case "children":
      return "Fill in";
    case "compare":
      return text.endsWith("to correct") ? "Put right" : "Start comparing";
    case "dates":
      return "Add dates";
    case "expiry":
      return count === 1 ? "Look at it" : "Look at them";
    case "people":
      return text.startsWith("The sheet") ? "Choose the sheet again" : "Look at it";
    case "passports":
      return text.includes("need") || text.includes("did not") ? "Look at them" : "Add passports";
    case "rooms":
      if (text === "The rooms can be filled now") {
        return "Fill the rooms";
      }
      if (text === "No hotel yet") {
        return "Add a hotel";
      }
      return text.includes("check that") ? "Look at the rooms" : "Give them rooms";
    case "tickets":
      return "See who";
    case "tourManager":
      return "Choose";
    default:
      return "Open visas";
  }
}

function Steps({ isFirst, trip }: { isFirst: boolean; trip: Departure }) {
  const { open, reader, today } = useOperations();
  // What is about the whole trip stands beside its first group only.
  const extras = tripExtras(trip, reader, today).filter(({ kind }) => isFirst || kind !== "people");
  const needs = [...tripSteps(trip, reader), ...extras];
  // The same first thing as on To do.
  const [first] = inOrder(needs).filter(({ mark }) => mark === "act" || mark === "todo");
  return (
    <ul className="ops-steps">
      {needs.map((need) => (
        <li data-mark={need.mark} key={`${need.kind}${need.thing}`}>
          <button className="ops-step" onClick={() => open(need.thing)} type="button">
            <TripMark mark={need.mark} />
            <b>{need.label}</b>
            <span className="ops-step-text">{need.text}</span>
          </button>
          <span className={need.late ? "ops-late" : "ops-small"}>{dueWords(need, today)}</span>
          {need === first && reader.canEdit ? (
            <Button onClick={() => open(need.thing)} type="button" variant="primary">
              {verbOf(need)}
            </Button>
          ) : null}
          {need.kind === "tickets" && need.mark === "other" ? (
            <Button onClick={() => open(need.thing)} type="button" variant="outline">
              See who
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A group nobody is in yet, or one that is away or over, has one sentence in place of its steps. */
const showsSteps = (trip: Departure, reader: TripReader, today: string) =>
  trip.steps.length > 0 && tripHead(trip, reader, today).mark !== "quiet";

function GroupState({
  isFirst,
  isOnly,
  trip,
}: {
  isFirst: boolean;
  isOnly: boolean;
  trip: Departure;
}) {
  const { reader, today } = useOperations();
  const head = tripHead(trip, reader, today);
  const end = trip.endDate ?? trip.startDate;
  const hasSteps = showsSteps(trip, reader, today);
  return (
    <section aria-label={isOnly ? "What this trip needs" : `What ${tripName(trip)} needs`}>
      {isOnly ? null : (
        <h2 className="ops-sub">
          {tripName(trip)}
          {trip.startDate ? `, ${dayRange(trip.startDate, trip.endDate)}` : ""}
        </h2>
      )}
      {isReady(trip, reader, today) ? (
        <p className="ops-ready">
          <TripMark mark="done" />
          <span>
            <b>Ready to travel.</b> {reader.canEdit ? "Open a line below to change something." : ""}
          </span>
        </p>
      ) : null}
      {hasSteps ? (
        <Steps isFirst={isFirst} trip={trip} />
      ) : (
        <p className="ops-ready" role={trip.counting ? "status" : undefined}>
          <TripMark mark={head.mark} />
          <span>
            {head.text}.
            {hasEnded(trip, today) && end && reader.readsPassports
              ? ` Passports are deleted on ${fullDay(addDays(end, DAYS_KEPT))}.`
              : ""}
          </span>
        </p>
      )}
    </section>
  );
}

/** Passports bring their own people. Without them, and for who has none yet, there are two other ways. */
function NobodyYet({ trip }: { trip: Departure }) {
  const { open, passportsOff, reader } = useOperations();
  if (!reader.canEdit) {
    return <p className="ops-why">Operations adds them.</p>;
  }
  const byThemselves = mayAddPassports(trip, reader)
    ? "They are added when their passports are read."
    : `${whoAddsPassports(trip)} The people come in with them.`;
  return (
    <>
      <p className="ops-why">
        {passportsOff
          ? "Add them by hand, or bring in a sheet."
          : `${byThemselves} You can also add them by hand, or bring in a sheet.`}
      </p>
      <div className="ops-do">
        <Button onClick={() => open(tripThing("add", trip))} type="button" variant="outline">
          Add a person
        </Button>
        <Button onClick={() => open(tripThing("sheets", trip))} type="button" variant="outline">
          Bring in a sheet
        </Button>
      </div>
    </>
  );
}

function TripPeople({ groups, trip }: { groups: readonly Departure[]; trip: Departure }) {
  const { isComplete, people } = useTripPeople(trip.jobCardId);
  const isCounting = groups.some(({ counting }) => counting);
  const total = isCounting
    ? people.filter(isGoing).length
    : groups.reduce((sum, group) => sum + group.travellers, 0);
  const knownWords = total > 0 ? plural(total, "person", "people") : "Nobody yet";
  const totalWords = isCounting && !isComplete ? "Counting the people" : knownWords;
  const lines = people.map((person) => ({
    person,
    trip: groups.find((group) => isInGroup(person, group)) ?? trip,
  }));
  const off = isComplete ? people.length - total : 0;
  return (
    <section aria-label="People on this trip">
      <h2 className="ops-sub">
        {totalWords}
        {off > 0 ? <span className="ops-small">, {off} not travelling</span> : null}
      </h2>
      {isComplete && people.length === 0 ? (
        <NobodyYet trip={trip} />
      ) : (
        <>
          {groups.length > 1 ? (
            <GroupChips groups={groups} tableKey={trip.jobCardId} total={total} />
          ) : null}
          <PeopleTable isWhole={isComplete} lines={lines} tableKey={trip.jobCardId} trip={trip} />
        </>
      )}
    </section>
  );
}

/** Nothing has come in yet, and the trip can take passports: the page starts with the place to drop them. */
function useIsNew(groups: readonly Departure[], trip: Departure | undefined) {
  const { drops, reader } = useOperations();
  if (!(trip?.startDate && mayAddPassports(trip, reader)) || drops.of(trip)) {
    return false;
  }
  const [passports] = tripSteps(trip, reader);
  return (
    groups.every(({ travellers }) => travellers === 0) &&
    (passports?.case === "nobodyYet" || passports?.case === "driveMissing")
  );
}

function TripHeader({
  canAddPassports,
  groups,
  isOver,
  trip,
}: {
  canAddPassports: boolean;
  groups: readonly Departure[];
  isOver: boolean;
  trip: Departure;
}) {
  const { open, reader } = useOperations();
  const sheets = useSheets();
  const facts = [
    trip.jobCode,
    trip.destination,
    trip.startDate
      ? dayRange(trip.startDate, groups.at(-1)?.endDate ?? trip.endDate)
      : "no dates yet",
    trip.counting
      ? "still counting"
      : peopleWords(
          groups.reduce((sum, { travellers }) => sum + travellers, 0),
          trip.bookedPax
        ),
  ].filter(Boolean);
  return (
    <header className="ops-head">
      <div>
        <h1>{trip.clientName}</h1>
        <p>
          {facts.join(", ")}.{trip.startDate ? ` ${isOver ? "Ended" : inDays(trip)}.` : ""}
        </p>
      </div>
      <div className="ops-head-do">
        <Button onClick={() => open(tripThing("details", trip))} type="button" variant="outline">
          Trip details
        </Button>
        {reader.canEdit || sheets.length > 0 ? (
          <Button onClick={() => open(tripThing("sheets", trip))} type="button" variant="outline">
            <FileSpreadsheet aria-hidden="true" size={16} /> Sheets
          </Button>
        ) : null}
        {canAddPassports ? (
          <Button
            onClick={() => open(tripThing("passports", trip))}
            type="button"
            variant="outline"
          >
            <Upload aria-hidden="true" size={16} /> Add passports
          </Button>
        ) : null}
      </div>
    </header>
  );
}

export function TripPage({ jobCardId }: { jobCardId: string }) {
  const { passportsOff, reader, today } = useOperations();
  const views = useAllowedViews();
  const groups = useTripGroups(jobCardId);
  const trip = groups?.find((group) => !hasEnded(group, today)) ?? groups?.[0];
  const cameFrom = useLastView(views.map(({ id }) => id));
  const isNew = useIsNew(groups ?? [], trip);
  if (groups === undefined) {
    return <TripsLoading />;
  }
  if (!(groups && trip)) {
    return (
      <CalmMessage title="This trip is not here">
        <p>It may have been deleted, or the link is old.</p>
        <Link className="ops-link" href={viewHref("trips")} prefetch={false}>
          Show all trips
        </Link>
      </CalmMessage>
    );
  }
  const back = views.find(({ id }) => id === cameFrom);
  // What is about the whole trip stands beside the first group that has lines at all.
  const firstShown = groups.find((group) => showsSteps(group, reader, today));
  const isOver = groups.every((group) => hasEnded(group, today));
  return (
    <div className="ops-page">
      <Link className="ops-back" href={viewHref(back?.id ?? "trips")} prefetch={false}>
        <ArrowLeft aria-hidden="true" size={16} />
        {back?.label ?? "Trips"}
      </Link>
      <TripHeader
        canAddPassports={mayAddPassports(trip, reader) && !isNew && !isOver && !passportsOff}
        groups={groups}
        isOver={isOver}
        trip={trip}
      />
      {mayReadPassports(trip, reader) ? <ReadingLine trip={trip} /> : null}
      {reader.canEdit
        ? groups.map((group) => <UnsentFiles key={tripKey(group)} trip={group} />)
        : null}
      {isNew ? (
        <PassportDrop big trip={trip} />
      ) : (
        groups.map((group) => (
          <GroupState
            isFirst={group === firstShown}
            isOnly={groups.length === 1}
            key={tripKey(group)}
            trip={group}
          />
        ))
      )}
      <TripPeople groups={groups} trip={trip} />
    </div>
  );
}
