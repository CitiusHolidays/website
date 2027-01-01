"use client";

import { Info, Luggage } from "lucide-react";
import Link from "next/link";
import type { ChangeEvent, ReactNode } from "react";
import { PortalSearchField } from "@/components/portal/PortalSearchField";
import { Button } from "@/components/ui/application-button";
import { Select } from "@/components/ui/application-select";
import { tripCount } from "@/lib/portal/tripNeeds";
import { headline, tripsWaiting } from "@/lib/portal/tripToDo";
import { GhostRows } from "./GhostRows";
import { OfflineNotice } from "./OfflineNotice";
import { TRIP_VIEWS, type TripView, viewHref } from "./operationsAddress";
import { useOperations } from "./operationsContext";

const WHOSE = [
  { label: "All trips", value: "" },
  { label: "My trips", value: "mine" },
];

export function useAllowedViews() {
  const { reader } = useOperations();
  return TRIP_VIEWS.filter(({ id }) => reader.canEdit || id !== "todo");
}

function ViewSwitch({ current }: { current: TripView }) {
  const { toDo } = useOperations();
  const waiting = tripsWaiting(toDo);
  return (
    <nav aria-label="Three ways to see the trips" className="ops-switch">
      {useAllowedViews().map(({ id, label }) => (
        <Link
          aria-current={id === current ? "page" : undefined}
          href={viewHref(id)}
          key={id}
          prefetch={false}
        >
          {label}
          {id === "todo" && waiting > 0 ? <span className="tabular-nums"> {waiting}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

function FindTrip() {
  const { mine, search, setMine, setSearch } = useOperations();
  return (
    <div className="flex min-w-0 gap-2 max-sm:w-full">
      <PortalSearchField
        label="Find a trip"
        onChange={(event: ChangeEvent<HTMLInputElement>) => setSearch(event.target.value)}
        placeholder="Find a trip"
        value={search}
        wrapperClassName="min-w-0 flex-1 sm:w-60"
      />
      <div className="w-32 shrink-0">
        <Select
          aria-label="Whose trips"
          className="portal-input min-h-11 w-full"
          onValueChange={(value) => setMine(value === "mine")}
          options={WHOSE}
          value={mine ? "mine" : ""}
        />
      </div>
    </div>
  );
}

/** The switch over the three views, and the one search they share. */
export function OperationsFrame({
  children,
  current,
  withSearch = true,
}: {
  children: ReactNode;
  current: TripView;
  withSearch?: boolean;
}) {
  const { driveOff, more, reader, trips } = useOperations();
  return (
    <div className="ops">
      <div className="ops-strip">
        <ViewSwitch current={current} />
        {withSearch && trips?.length ? <FindTrip /> : null}
      </div>
      <OfflineNotice />
      {driveOff && reader.canEdit ? (
        <p className="ops-notice" role="note">
          <Info aria-hidden="true" className="mt-0.5 shrink-0" size={18} />
          {driveOff}
        </p>
      ) : null}
      {more ? (
        <p className="ops-notice" role="note">
          There are more trips than fit here. Those that leave last are missing.
        </p>
      ) : null}
      {children}
    </div>
  );
}

export function CalmMessage({ children, title }: { children?: ReactNode; title: string }) {
  return (
    <div className="ops-calm">
      <h1>{title}</h1>
      {children}
    </div>
  );
}

/** `movesOn`: an address that goes to another page at once. The browser may keep it, so it says nothing. */
export function TripsLoading({ movesOn = false }: { movesOn?: boolean }) {
  return (
    <div aria-busy="true" className="ops-page">
      {movesOn ? null : (
        <p className="sr-only" role="status">
          Loading the trips
        </p>
      )}
      <div className="ops-ghost-head" />
      <GhostRows />
    </div>
  );
}

/** The same three answers in every view when there is no trip to show. Null when there is one. */
export function useNothingToShow() {
  const { mine, search, setMine, setSearch, shown, trips } = useOperations();
  if (!trips) {
    return <TripsLoading />;
  }
  if (trips.length === 0) {
    return (
      <CalmMessage title="No trips yet">
        <Luggage aria-hidden="true" className="-order-1 text-brand-muted" size={32} />
        <p>
          A trip appears here as soon as its Job Card is made, with its folder for the passports.
        </p>
      </CalmMessage>
    );
  }
  if (shown.length > 0) {
    return null;
  }
  const showAll = () => {
    setMine(false);
    setSearch("");
  };
  return (
    <CalmMessage title="No trip matches">
      <p>
        {search.trim()
          ? `Nothing called "${search.trim()}"${mine ? " among your trips" : ""}.`
          : "None of the trips are yours."}
      </p>
      <Button onClick={showAll} type="button" variant="outline">
        Show all trips
      </Button>
    </CalmMessage>
  );
}

/** "3 trips need you, 2 late": the same trips as on To do. */
export function useHeadline() {
  const { reader, toDo } = useOperations();
  return headline(toDo, reader, true);
}

/** "24 trips", and with a search on "3 of 24 trips match". */
export function useTripCount() {
  const { mine, more, search, shown, trips } = useOperations();
  const all = tripCount(trips ?? [], more);
  return mine || search.trim()
    ? `${tripCount(shown)} of ${all.replace("More", "more")} ${shown.length === 1 ? "matches" : "match"}`
    : all;
}
