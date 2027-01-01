"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useId } from "react";
import { accountPaymentsHref } from "@/lib/account/accountAddress";
import {
  dateRange,
  isTripOver,
  packForConfirmedTrip,
  planOfConfirmedTrip,
} from "@/lib/account/arrivalPack";
import { formatCount } from "@/lib/countMessage";
import { ArrivalPackButton } from "./ArrivalPackButton";
import { DayPlan, PLAN_LINK, planTitleClass } from "./DayPlan";
import { TripReminder } from "./TripReminder";
import { TripVisa } from "./TripVisa";

const COLUMNS = "grid gap-x-16 gap-y-10 lg:grid-cols-[minmax(0,1fr)_20rem]";

const lastDay = ({ travelEndDate, travelStartDate }) => travelEndDate || travelStartDate;

/** Trips by their first day. One without dates is still to come, after those that have them. */
function byStart(left, right) {
  if (!(left.travelStartDate && right.travelStartDate)) {
    return Number(!left.travelStartDate) - Number(!right.travelStartDate);
  }
  return left.travelStartDate.localeCompare(right.travelStartDate);
}

/**
 * The trip under way, or else the next one, comes first; then later trips, and past ones last. The
 * reader's own `clock` decides, as it does for "Today": in the Americas a trip's last day goes on for
 * hours after that date has ended in India.
 */
export function inOrderOfUse(trips, clock) {
  const isOver = (trip) => Boolean(clock && lastDay(trip)) && lastDay(trip) < clock.slice(0, 10);
  const open = trips.filter((trip) => !isOver(trip)).sort(byStart);
  const lead = open.find(({ itinerary }) => itinerary?.content.trim());
  return { lead, trips: [...open, ...trips.filter(isOver)] };
}

/** On these days a phone gives its first screen to today. `clock` starts with the reader's own date. */
export const isUnderWay = (trip, clock) =>
  Boolean(clock) &&
  trip.travelStartDate <= clock.slice(0, 10) &&
  clock.slice(0, 10) <= lastDay(trip);

function Fact({ label, value }) {
  return (
    <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] items-baseline gap-x-4 border-[var(--account-border)] border-b py-3">
      <dt className="text-[var(--account-muted)] text-sm">{label}</dt>
      <dd className="min-w-0 text-[var(--account-ink)] text-sm [overflow-wrap:anywhere]">
        {value}
      </dd>
    </div>
  );
}

function TripRecord({ canPay, hasArrivalPacks, id, referenceNow, reminders, trip }) {
  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="account-focus max-w-[42rem] scroll-mt-28"
      id={id}
      tabIndex={-1}
    >
      {hasArrivalPacks && packForConfirmedTrip(trip, referenceNow) ? (
        <div className="mb-8">
          <ArrivalPackButton tripKey={trip.tripKey} />
        </div>
      ) : null}
      <h4
        className="border-[var(--account-night)] border-b-2 pb-2 font-heading font-semibold text-[var(--account-night)] text-lg leading-snug tracking-[-0.015em]"
        id={`${id}-heading`}
      >
        Trip record
      </h4>
      <dl>
        <Fact label="Status" value="Confirmed" />
        {trip.queryCode ? <Fact label="Reference" value={trip.queryCode} /> : null}
        <Fact label="Job card" value={trip.jobCode || "In preparation"} />
        <Fact label="Preparation status" value={trip.jobStatus || "Confirmed offer received"} />
        <Fact
          label="Your access"
          value={trip.entitlement?.role === "organizer" ? "Organizer access" : "Traveller access"}
        />
      </dl>
      {canPay ? (
        <Link
          className="account-focus mt-5 inline-flex min-h-11 items-center rounded-full border border-[var(--account-night)] px-5 font-semibold text-[var(--account-night)] text-sm transition-colors hover:bg-[var(--account-night)] hover:text-white"
          href={accountPaymentsHref({ tripKey: trip.tripKey })}
        >
          Invoices and payments
        </Link>
      ) : null}
      <TripReminder referenceNow={referenceNow} reminders={reminders} trip={trip} />
      <p className="mt-5 text-pretty text-[var(--account-muted)] text-sm leading-normal">
        This packet reflects the confirmed Citius record and cannot change staff, payment, passport,
        or visa records.
      </p>
    </section>
  );
}

function TripPlan({ isLead, recordId, referenceNow, trip }) {
  const { days, planText } = planOfConfirmedTrip(trip);
  return (
    <DayPlan
      days={days}
      endDate={trip.travelEndDate}
      isLead={isLead}
      level={4}
      planText={planText || (days.length > 0 ? "" : "Your frozen itinerary is being finalized.")}
      recordId={recordId}
      referenceNow={referenceNow}
      startDate={trip.travelStartDate}
    />
  );
}

/** One trip the office confirmed. The lead trip's plan is open; the plan of any other opens by a press. */
export function ConfirmedTrip({ isLarge, isLead, isNow, trip, ...record }) {
  const recordId = useId();
  const { confirmedPax, destination, itinerary, travelEndDate, travelStartDate, visa } = trip;
  const title = itinerary?.title || destination;
  const facts = [
    destination === title ? "" : destination,
    dateRange(travelStartDate, travelEndDate),
    confirmedPax === undefined ? "" : formatCount(confirmedPax, "traveller"),
  ].filter(Boolean);
  let size = { long: "text-2xl", short: "text-3xl" };
  if (isLarge) {
    size = {
      long: `${isNow ? "text-2xl" : "text-3xl"} sm:text-4xl`,
      short: `${isNow ? "text-3xl" : "text-4xl"} sm:text-5xl lg:text-6xl`,
    };
  }
  const heading = (
    <>
      <h3 className={`text-[var(--account-blue)] ${planTitleClass(title, size)}`}>{title}</h3>
      <div
        className={`text-[var(--account-night)] leading-relaxed sm:mt-4 sm:flex sm:flex-wrap sm:gap-x-10 ${
          isNow ? "mt-2 max-sm:text-sm" : "mt-4"
        }`}
      >
        {facts.map((fact) => (
          <p key={fact}>{fact}</p>
        ))}
      </div>
    </>
  );
  const tripRecord = <TripRecord {...record} id={recordId} trip={trip} />;
  // Once the trip is over nobody needs its papers.
  const isNeeded = visa && !(lastDay(trip) && isTripOver(trip, record.referenceNow));
  const tripVisa = isNeeded ? <TripVisa visa={visa} /> : null;
  return (
    <article className="border-[var(--account-border)] border-t pt-10 pb-12 first:border-t-0 first:pt-0 last:pb-0 sm:pb-16">
      {isLead ? heading : null}
      <div className={`${COLUMNS} ${isLead ? "mt-5 lg:mt-10" : ""}`}>
        {isLead ? (
          <div className="min-w-0">
            <TripPlan isLead recordId={recordId} referenceNow={record.referenceNow} trip={trip} />
            {tripVisa}
          </div>
        ) : (
          <div className="min-w-0">
            {heading}
            {itinerary ? (
              <details className="group mt-3">
                <summary
                  className={`cursor-pointer list-none [&::-webkit-details-marker]:hidden ${PLAN_LINK}`}
                >
                  Day by day
                  <ChevronDown
                    aria-hidden="true"
                    className="shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                    size={16}
                  />
                </summary>
                <TripPlan isLead={false} referenceNow={record.referenceNow} trip={trip} />
              </details>
            ) : null}
            {tripVisa}
          </div>
        )}
        {tripRecord}
      </div>
    </article>
  );
}
