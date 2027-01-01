"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/application-button";
import { dayRange, plural, tripKey, tripName } from "@/lib/portal/tripNeeds";
import { TripsLoading } from "./OperationsFrame";
import { tripHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";
import { isAssignedTo, type Manager, useAssignments, useManagers } from "./useManagers";

export function ManagersPage() {
  const { open, reader, trips } = useOperations();
  const managers = useManagers();
  const assignments = useAssignments();
  if (!(managers && assignments && trips)) {
    return <TripsLoading />;
  }
  const tripsOf = (manager: Manager) => {
    const own = assignments.filter((one) => isAssignedTo(one, manager));
    return trips.filter((trip) =>
      own.some(
        (one) =>
          one.jobCardId === trip.jobCardId &&
          (!one.travelBatchId || one.travelBatchId === trip.travelBatchId)
      )
    );
  };
  return (
    <div className="ops-page">
      <header className="ops-head">
        <div>
          <h1>Tour managers</h1>
          <p>
            {plural(managers.length, "person", "people")}, staff and outside people in one list.
          </p>
        </div>
        {reader.canChooseTourManager ? (
          <Button onClick={() => open("manager.profile.new")} type="button" variant="outline">
            <Plus aria-hidden="true" size={16} /> Add someone
          </Button>
        ) : null}
      </header>
      {managers.length === 0 ? <p>Nobody leads trips yet.</p> : null}
      <ul className="ops-lines">
        {managers.map((manager) => {
          const led = manager.isActive ? tripsOf(manager) : [];
          return (
            <li key={manager.id}>
              <span className="min-w-0">
                <b>{manager.name}</b>
                <span className="ops-small">
                  {[
                    manager.kind === "staff" ? "Citius staff" : "Outside",
                    manager.base,
                    manager.knows && `knows ${manager.knows}`,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              <span className="min-w-0">
                {!manager.isActive && "Not leading trips"}
                {manager.isActive && led.length === 0 && "Free"}
                {led.map((trip) => (
                  <span className="block" key={tripKey(trip)}>
                    {trip.daysToGo !== null && trip.daysToGo <= 0 ? "Away with " : "Next with "}
                    <Link className="ops-link" href={tripHref(trip)} prefetch={false}>
                      {tripName(trip)}
                    </Link>
                    , {dayRange(trip.startDate, trip.endDate)}
                  </span>
                ))}
              </span>
              <Button
                aria-label={`Open ${manager.name}`}
                onClick={() => open(`manager.${manager.kind}.${manager.id}`)}
                type="button"
                variant="outline"
              >
                Open
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
