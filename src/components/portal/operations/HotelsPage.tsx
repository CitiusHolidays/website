"use client";

import { type ChangeEvent, useState } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { Button } from "@/components/ui/application-button";
import { plural, shortDay, tripCount, tripKey, tripName, tripThing } from "@/lib/portal/tripNeeds";
import { TripsLoading, useNothingToShow } from "./OperationsFrame";
import { mayChangeHotel } from "./offered";
import { useOperations } from "./operationsContext";
import { useTripHotels } from "./useHotels";

export function HotelsPage() {
  const { more, open, reader, trips } = useOperations();
  const hotels = useTripHotels();
  const nothing = useNothingToShow();
  const [search, setSearch] = useState("");
  if (nothing) {
    return nothing;
  }
  if (!hotels) {
    return <TripsLoading />;
  }
  const ids = new Set((trips ?? []).map(({ jobCardId }) => String(jobCardId)));
  const total = hotels.filter(({ jobCardId }) => ids.has(jobCardId)).length;
  const words = search.trim().toLowerCase();
  const lines = (trips ?? [])
    .map((trip) => ({
      own: hotels.filter(
        ({ jobCardId, travelBatchId }) =>
          jobCardId === trip.jobCardId && (!travelBatchId || travelBatchId === trip.travelBatchId)
      ),
      trip,
    }))
    .filter(
      ({ own, trip }) =>
        !words ||
        [tripName(trip), trip.destination, ...own.flatMap(({ city, name }) => [name, city])]
          .join(" ")
          .toLowerCase()
          .includes(words)
    );
  return (
    <div className="ops-page">
      <header className="ops-head">
        <div>
          <h1>Hotels</h1>
          <p>
            {plural(total, "hotel")} for {tripCount(trips ?? [], more)}, soonest first.
          </p>
        </div>
        <PortalSearchField
          label="Find a hotel"
          onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
          placeholder="A hotel, city or client"
          value={search}
          wrapperClassName="w-full sm:w-60"
        />
      </header>
      {lines.length === 0 ? <p>No hotel matches.</p> : null}
      <ul className="ops-lines">
        {lines.map(({ own, trip }) => {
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
              {reader.canEdit && (own.length > 0 || mayChangeHotel(trip, trip)) ? (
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
