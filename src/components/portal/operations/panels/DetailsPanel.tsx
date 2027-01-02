"use client";

import { api } from "@convex/_generated/api";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePortalServerAccess } from "@/components/portal/PortalAccessContext";
import { Button } from "@/components/ui/application-button";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { hasPermission } from "@/lib/portal/permissions";
import {
  addDays,
  type Departure,
  dayRange,
  fullDay,
  groupName,
  mayReadPassports,
  plural,
  tripKey,
  tripThing,
} from "@/lib/portal/tripNeeds";
import { mayChangeGroups } from "../offered";
import { useOperations } from "../operationsContext";
import { FOOD_CHOICES } from "../people/peopleWords";
import { isGoing, type Person, useTripGroups, useTripPeople } from "../useTrip";
import { PanelBody, type TripPanelProps } from "./panelParts";
import { roomCountWords } from "./roomWords";

const DAYS_KEPT = 90;

function folderWords(folder: string | null | undefined, passportsOff: string) {
  if (folder === "ready") {
    return "Made with the Job Card. Files put there are picked up too.";
  }
  if (folder === "gone") {
    return "The folder is not in Google Drive any more.";
  }
  return passportsOff ? "Not made yet." : "Google Drive is making it.";
}

function FolderFact({ trip }: { trip: Departure }) {
  const { passportsOff } = useOperations();
  const progress = useQuery(api.crm.tripPassports.getProgress, { jobCardId: trip.jobCardId });
  const end = trip.endDate ?? trip.startDate;
  return (
    <>
      <div>
        <dt>Folder in Google Drive</dt>
        <dd>
          {trip.jobCode} {trip.clientName}
          <span className="ops-small">{folderWords(progress?.folder, passportsOff)}</span>
        </dd>
      </div>
      {end ? (
        <div>
          <dt>Passports are deleted on</dt>
          <dd>
            {fullDay(addDays(end, DAYS_KEPT))}
            <span className="ops-small">90 days after the trip ends, with the folder.</span>
          </dd>
        </div>
      ) : null}
    </>
  );
}

function RoomsFact({ trip }: { trip: Departure }) {
  const rooms = useQuery(api.crm.rooms.getTripRooms, { jobCardId: trip.jobCardId });
  const group = rooms?.groups.find(({ travelBatchId }) => travelBatchId === trip.travelBatchId);
  return group && group.rooms.length > 0 ? (
    <div>
      <dt>Rooms</dt>
      <dd>{roomCountWords(group.rooms, group.extraBeds)}</dd>
    </div>
  ) : null;
}

/** Where people are allowed to change the Job Card itself. */
function JobCardLink({ trip }: { trip: Departure }) {
  const access = usePortalServerAccess();
  return hasPermission(access, P.VIEW_JOB_CARDS) ? (
    <Link className="ops-link" href={`/portal/job-cards/${trip.jobCardId}`} prefetch={false}>
      {trip.jobCode}
    </Link>
  ) : (
    trip.jobCode
  );
}

function Groups({ groups, trip }: { groups: readonly Departure[]; trip: Departure }) {
  const { open, reader } = useOperations();
  return groups.length > 1 || groups[0]?.travelBatchId ? (
    <ul className="ops-names">
      {groups.map((group) => (
        <li key={tripKey(group)}>
          <span className="min-w-0">
            <b>{groupName(group) || "People without a group"}</b>
            <span className="ops-small">
              {dayRange(group.startDate, group.endDate)},{" "}
              {plural(group.travellers, "person", "people")},{" "}
              {group.tourManagerName ? `led by ${group.tourManagerName}` : "no tour manager yet"}
            </span>
          </span>
          {reader.canEdit && group.travelBatchId && mayChangeGroups(group) ? (
            <Button
              aria-label={`Change ${groupName(group)}`}
              onClick={() => open(tripThing("group", trip, group.travelBatchId ?? ""))}
              type="button"
              variant="small"
            >
              Change
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  ) : (
    <p className="ops-why">
      Everybody travels together. Make groups when people go on different dates.
    </p>
  );
}

/** Who goes, and what they eat. */
function PeopleFacts({ people }: { people: readonly Person[] }) {
  const going = people.filter(isGoing);
  const children = going.filter(({ isMinor }) => isMinor).length;
  const food = FOOD_CHOICES.map(
    (choice) =>
      [
        choice,
        going.filter(
          (person) =>
            person.foodPreference === choice && !person.notRecordedFields.includes("foodPreference")
        ).length,
      ] as const
  ).filter(([, count]) => count > 0);
  return (
    <>
      {going.length > 0 ? (
        <div>
          <dt>People</dt>
          <dd>
            {plural(going.length, "person", "people")}
            {children > 0 ? `, ${children} of them ${children === 1 ? "a child" : "children"}` : ""}
            {people.length > going.length ? (
              <span className="ops-small">{people.length - going.length} not travelling</span>
            ) : null}
          </dd>
        </div>
      ) : null}
      {food.length > 0 ? (
        <div>
          <dt>Food</dt>
          <dd>{food.map(([name, count]) => `${name} ${count}`).join(", ")}</dd>
        </div>
      ) : null}
    </>
  );
}

export function DetailsPanel({ trip }: TripPanelProps) {
  const { open, reader } = useOperations();
  const groups = useTripGroups(trip.jobCardId) ?? [];
  const { people } = useTripPeople(trip.jobCardId, trip.travelBatchId);
  // Groups have dates of their own, which "Change" beside each of them sets.
  const maySetDates = trip.canSetDates && groups.length < 2 && !trip.travelBatchId;
  return (
    <PanelBody title="Trip details">
      <dl className="ops-facts">
        <div>
          <dt>Job Card</dt>
          <dd>
            <JobCardLink trip={trip} />
            <span className="ops-small">
              {plural(trip.bookedPax, "person", "people")} agreed,{" "}
              {trip.startDate ? dayRange(trip.startDate, trip.endDate) : "no dates yet"}.{" "}
              {maySetDates ? "The number" : "Dates and the number"} of people{" "}
              {maySetDates ? "is" : "are"} changed on the Job Card.
            </span>
            {maySetDates ? (
              <Button
                className="ops-link"
                onClick={() => open(tripThing("dates", trip))}
                type="button"
              >
                {trip.startDate ? "Change the dates" : "Add dates"}
              </Button>
            ) : null}
          </dd>
        </div>
        {trip.operationsOwnerName ? (
          <div>
            <dt>Operations owner</dt>
            <dd>{trip.operationsOwnerName}</dd>
          </div>
        ) : null}
        <PeopleFacts people={people} />
        {reader.seesHotels ? <RoomsFact trip={trip} /> : null}
        {mayReadPassports(trip, reader) ? <FolderFact trip={trip} /> : null}
      </dl>
      <h4 className="ops-sub">Groups</h4>
      <Groups groups={groups} trip={trip} />
      {reader.canEdit && mayChangeGroups(trip) ? (
        <Button
          className="mt-3"
          onClick={() => open(tripThing("group", trip, "new"))}
          type="button"
          variant="outline"
        >
          Add a group
        </Button>
      ) : null}
    </PanelBody>
  );
}
