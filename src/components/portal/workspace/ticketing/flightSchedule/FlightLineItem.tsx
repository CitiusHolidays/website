import { Missing } from "../../queryList/QueryCells";
import { BookingBadge } from "../BookingBadge";
import type { FlightLine } from "./flightLines";

/** The same columns for the labels and every line, so the days read as one table. */
export const FLIGHT_GRID =
  "gap-x-3 xl:gap-x-5 md:grid-cols-[6.5rem_minmax(0,1fr)_minmax(5.75rem,0.8fr)_minmax(0,2.4fr)_2.5rem_7.5rem]";

const META = "text-[length:var(--portal-meta-size)] text-brand-muted";

function BookingState({ line, moreToLoad }: { line: FlightLine; moreToLoad: boolean }) {
  const { booking } = line;
  if (!booking) {
    return <Missing>{moreToLoad ? "PNR not loaded" : "No PNR"}</Missing>;
  }
  return (
    <span title={`PNR ${booking.codes.join(", ")}`}>
      <BookingBadge
        codes={booking.codes}
        issuedSeats={booking.issuedSeats}
        state={booking.state}
        totalSeats={booking.totalSeats}
      />
    </span>
  );
}

/** The Job Card, the client, and what the group's own route adds to this flight's two airports. */
function groupFacts({ clientName, groupRoute, jobCode }: FlightLine) {
  return [jobCode, clientName, groupRoute].filter(Boolean).join(" · ");
}

export function FlightLineItem({
  codesShown,
  line,
  moreToLoad,
}: {
  /** Adds the Job Card code and the group's route to the client. */
  codesShown: boolean;
  line: FlightLine;
  moreToLoad: boolean;
}) {
  const journey = [line.duration, line.transit && `Transit ${line.transit}`]
    .filter(Boolean)
    .join(" · ");
  const facts = groupFacts(line);
  return (
    <li
      className={`${FLIGHT_GRID} grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-y-1 px-2.5 py-1.5 text-brand-dark text-sm leading-[1.125rem] max-md:py-3`}
    >
      <span className="whitespace-nowrap tabular-nums">
        <span className="sr-only">Departs </span>
        {line.departTime || "—"}
        <span aria-hidden>{" – "}</span>
        <span className="sr-only">, arrives </span>
        {line.arriveTime || "—"}
      </span>
      <span className="min-w-0 max-md:order-3 max-md:col-span-2">
        <span className="block font-medium md:truncate" title={line.airline}>
          {line.airline}
        </span>
        <span className={`block tabular-nums ${META}`}>
          {line.flightNumber || "No flight number"}
        </span>
      </span>
      <span className="min-w-0 max-md:order-4 max-md:col-span-2">
        <span className="block md:truncate">{`${line.origin} to ${line.destination}`}</span>
        {journey ? (
          <span className={`block md:truncate ${META}`} title={journey}>
            {journey}
          </span>
        ) : null}
      </span>
      <span className="min-w-0 max-md:order-5">
        <span className="block md:truncate" title={line.groupName}>
          {line.groupName}
        </span>
        <span className={`block md:truncate ${META}`} title={facts}>
          {codesShown ? facts : line.clientName || line.jobCode}
        </span>
      </span>
      <span className="text-right tabular-nums max-md:order-6 max-md:self-start">
        {line.booking ? (
          <>
            {line.booking.totalSeats}
            <span className="md:sr-only"> pax</span>
          </>
        ) : (
          <span className="max-md:hidden">-</span>
        )}
      </span>
      <span className="max-md:order-2 max-md:justify-self-end">
        <BookingState line={line} moreToLoad={moreToLoad} />
      </span>
    </li>
  );
}
