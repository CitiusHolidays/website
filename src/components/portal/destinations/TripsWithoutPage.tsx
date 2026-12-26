"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import { travellerAppHref } from "../travellerApp/travellerAppAddress";
import { type TripWithoutPage, whereTripsGo } from "./destinationWords";

/** Upcoming trips whose travellers have nothing to read about where they are going. */
export function TripsWithoutPage({
  more,
  trips,
}: {
  /** There are more than were looked at. */
  more: boolean;
  trips: readonly TripWithoutPage[];
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const count = trips.length;
  if (count === 0) {
    return null;
  }
  const figure = more ? `${count} or more` : String(count);
  const see = count === 1 ? "See it" : `See the ${count}`;
  const toggleLabel = open ? "Close the list" : see;
  return (
    <section
      aria-label="Trips without a destination page"
      className="mb-4 rounded-[var(--portal-control-radius)] bg-brand-light px-3.5 text-sm"
    >
      <div className="flex items-center gap-x-3">
        <span
          aria-hidden="true"
          className="size-2 shrink-0 self-start rounded-full bg-portal-attention-mark max-md:mt-5.5 md:self-center"
        />
        <p className="min-w-0 flex-1 text-pretty py-3 text-brand-dark">
          <span className="font-medium">
            {figure} {count === 1 ? "trip has" : "trips have"} no destination page.
          </span>{" "}
          {whereTripsGo(trips)}
        </p>
        <button
          aria-controls={id}
          aria-expanded={open}
          className="portal-quiet-btn -mr-2 shrink-0 max-md:self-start"
          onClick={() => setOpen((current) => !current)}
          type="button"
        >
          {toggleLabel}
        </button>
      </div>
      <ul
        className="max-h-80 divide-y divide-brand-border overflow-y-auto border-brand-border border-t"
        hidden={!open}
        id={id}
      >
        {trips.map(({ clientName, destination, jobCardId, jobCode, travelStartDate }) => (
          <li key={jobCardId}>
            <Link
              className="group flex min-h-11 flex-wrap items-baseline justify-between gap-x-4 py-2.5"
              href={travellerAppHref(jobCardId, "destination")}
              prefetch={false}
            >
              <span className="wrap-anywhere font-medium text-citius-blue group-hover:underline">
                {clientName}
              </span>
              <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                {[
                  destination || "No destination yet",
                  formatDisplayDate(travelStartDate),
                  jobCode,
                ].join(" · ")}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
