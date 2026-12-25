// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { api } from "@convex/_generated/api";
import { useEffect, useRef, useState } from "react";
import { useTrackedPaginatedQuery, useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PartFrame } from "../../PartFrame";
import { PartWaiting } from "../../PartNotice";
import { usePartPlace } from "../../partPlace";
import { PhoneGroup, type TripGroup } from "../contacts/PhoneGroup";
import { RowForm } from "../contacts/RowForm";
import { useKeptRows } from "../contacts/useKeptRows";
import { useRowEdit } from "../contacts/useRowEdit";
import { FlightRow } from "./FlightRow";
import { HotelRow } from "./HotelRow";
import { HotelsFlightsScreen } from "./HotelsFlightsScreen";
import { hotelFields, hotelProblems, inOrderOfStay, NEW_HOTEL } from "./hotelFields";
import { hiddenWords, phoneFlights, type TripFlights } from "./tripWords";
import { useHotelDesk } from "./useHotelDesk";
import { WayLink } from "./WayLink";
import { ClashingBookings, WithoutFlight } from "./WithoutFlight";

const PAGE = 50;
const HEADING = "font-semibold text-brand-dark text-sm";
const NO_GROUPS: TripGroup[] = [];

/** All the trip's hotels. The list is read in steps over every Job Card, so it may come in pieces. */
function useTripHotels(jobCardId: string) {
  const { loadMore, results, status } = useTrackedPaginatedQuery(
    api.crm.ops.listHotels,
    { jobCardId },
    { initialNumItems: PAGE }
  );
  useEffect(() => {
    if (status === "CanLoadMore") {
      loadMore(PAGE);
    }
  }, [loadMore, status]);
  return status === "Exhausted" ? inOrderOfStay(results) : undefined;
}

function Flights({ data }: { data: TripFlights }) {
  const withoutRef = useRef<HTMLHeadingElement>(null);
  const clashingRef = useRef<HTMLHeadingElement>(null);
  const { jobCardId } = usePartPlace();
  const { clashing, flights, more, travelling, without } = data;
  const hidden = flights.map((flight) => hiddenWords(flight, jobCardId));
  if (flights.length === 0) {
    return (
      <p className="mt-2 max-w-prose text-pretty text-brand-muted text-sm">
        No flight yet. Import the flight sheet for this Job Card, and each flight shows here.{" "}
        <WayLink href="/portal/flights">Open Flights & PNR</WayLink>
      </p>
    );
  }
  return (
    <>
      <ul className="divide-y divide-brand-border">
        {flights.map((flight, index) => (
          <FlightRow
            explained={hidden.findIndex((words) => words?.text === hidden[index]?.text) < index}
            flight={flight}
            hidden={hidden[index]}
            key={flight.id}
            onSee={() => {
              const heading = flight.hiddenBy === "bookings" ? clashingRef : withoutRef;
              heading.current?.scrollIntoView({ block: "center" });
              heading.current?.focus({ preventScroll: true });
            }}
            unseenNamed={flight.hiddenBy === "bookings" ? clashing.count : without.count}
          />
        ))}
      </ul>
      {more ? (
        <p className="mt-3 text-brand-muted text-sm">
          This trip has more flights or groups than this page can list, so some are missing here.{" "}
          <WayLink href="/portal/flights">Open Flights & PNR</WayLink>
        </p>
      ) : null}
      {without.count === null ? (
        <p className="mt-3 text-brand-muted text-sm">
          This trip is too large to count who sees which flight.
        </p>
      ) : null}
      {without.count === 0 && clashing.count === 0 && travelling ? (
        <p className="mt-3 text-brand-muted text-sm">Everyone has a flight.</p>
      ) : null}
      <ClashingBookings clashing={clashing} headingRef={clashingRef} jobCardId={jobCardId} />
      <WithoutFlight
        hasCancelled={flights.some(({ hiddenBy }) => hiddenBy === "cancelled")}
        headingRef={withoutRef}
        jobCardId={jobCardId}
        without={without}
      />
    </>
  );
}

/** The trip's hotels, edited with what travellers read, then its flights and who sees each. */
export default function HotelsFlightsPart() {
  const { jobCardId } = usePartPlace();
  const hotels = useTripHotels(jobCardId);
  const data = useTrackedQuery(api.crm.travellerAppParts.flights, { jobCardId });
  const desk = useHotelDesk(jobCardId);
  const [group, setGroup] = useState("");
  const headingRef = useRef<HTMLHeadingElement>(null);
  const rows = useKeptRows(hotels);
  const { formRef, noticeRef, ...add } = useRowEdit({
    isNew: true,
    listRef: headingRef,
    save: (patch) => desk.add({ ...NEW_HOTEL, ...patch }),
    values: NEW_HOTEL,
  });

  const groups = data?.groups ?? NO_GROUPS;
  const phoneGroup = groups.find(({ id }) => id === group) ?? groups[0];
  const here = (rows ?? []).flatMap(({ gone, row }) => (gone ? [] : [row]));
  const { caption, shown } = phoneFlights(data?.flights ?? [], phoneGroup?.id);
  return (
    <PartFrame
      help="Comes from this Job Card. Rates, PNRs, ticket numbers and special instructions stay in the CRM."
      phone={
        <HotelsFlightsScreen
          caption={caption}
          flights={shown}
          hotels={here.filter(
            ({ travelBatchId }) => !travelBatchId || travelBatchId === phoneGroup?.id
          )}
        />
      }
      phoneSwitch={
        phoneGroup && groups.length > 1 ? (
          <PhoneGroup groups={groups} onChange={setGroup} value={phoneGroup.id} />
        ) : undefined
      }
      second={
        rows && data
          ? {
              id: "add-hotel",
              label: "Add a hotel",
              onSelect: add.begin,
            }
          : null
      }
    >
      {rows && data ? (
        <>
          <h4 className={`outline-none ${HEADING}`} ref={headingRef} tabIndex={-1}>
            Hotels
          </h4>
          {add.editing ? (
            <div className="border-brand-border border-b">
              <RowForm
                edit={add}
                fields={hotelFields(groups)}
                formRef={formRef}
                label="Add a hotel"
                noticeRef={noticeRef}
                problems={hotelProblems}
                saveLabel="Add hotel"
              />
            </div>
          ) : null}
          <ul className="divide-y divide-brand-border">
            {rows.map(({ gone, row }) => (
              <HotelRow
                desk={desk}
                gone={gone}
                groups={groups}
                hotel={row}
                key={row.id}
                listRef={headingRef}
              />
            ))}
          </ul>
          {here.length === 0 && !add.editing ? (
            <p className="mt-2 text-brand-muted text-sm">
              No hotel yet. Travellers see each one here with its address, phone and map.
            </p>
          ) : null}
          <h4 className={`mt-7 ${HEADING}`}>Flights</h4>
          <Flights data={data} />
        </>
      ) : (
        <PartWaiting />
      )}
    </PartFrame>
  );
}
