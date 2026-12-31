"use client";

import { Button } from "@/components/ui/application-button";
import { plural, shortDay, tripCount, tripKey, tripName, tripThing } from "@/lib/portal/tripNeeds";
import { TripsLoading, useNothingToShow } from "./OperationsFrame";
import { useOperations } from "./operationsContext";
import { useTripHotels } from "./useHotels";

export function HotelsPage() {
  const { more, open, reader, trips } = useOperations();
  const hotels = useTripHotels();
  const nothing = useNothingToShow();
  if (nothing) {
    return nothing;
  }
  if (!hotels) {
    return <TripsLoading />;
  }
  const ids = new Set((trips ?? []).map(({ jobCardId }) => String(jobCardId)));
  const total = hotels.filter(({ jobCardId }) => ids.has(jobCardId)).length;
  return (
    <div className="ops-page">
      <header className="ops-head">
        <div>
          <h1>Hotels</h1>
          <p>
            {plural(total, "hotel")} for {tripCount(trips ?? [], more)}, soonest first.
          </p>
        </div>
      </header>
      <ul className="ops-lines">
        {trips?.map((trip) => {
          const own = hotels.filter(
            ({ jobCardId, travelBatchId }) =>
              jobCardId === trip.jobCardId &&
              (!travelBatchId || travelBatchId === trip.travelBatchId)
          );
          const rooms = trip.steps.find(({ step }) => step === "rooms")?.done ?? 0;
          const kind = own.length > 0 ? "rooms" : "hotel";
          const verb = own.length > 0 ? "Open" : "Add a hotel";
          return (
            <li key={tripKey(trip)}>
              <span className="ops-line-when">
                {trip.startDate ? shortDay(trip.startDate) : "No date"}
              </span>
              <span className="min-w-0">
                <b>{own.map(({ name }) => name).join(", ") || "No hotel yet"}</b>
                <span className="ops-small">
                  {[
                    tripName(trip),
                    trip.destination,
                    rooms > 0 && `${plural(rooms, "person has", "people have")} a room`,
                    trip.extraBeds > 0 && plural(trip.extraBeds, "extra bed"),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              {reader.canEdit ? (
                <Button
                  aria-label={`${verb}${own.length > 0 ? "" : " for"} ${tripName(trip)}`}
                  onClick={() => open(tripThing(kind, trip, own.length > 0 ? "" : "new"))}
                  type="button"
                  variant="outline"
                >
                  {verb}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
