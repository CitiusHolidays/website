// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import Link from "next/link";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { jobPnrsHref, travellerSeatsHref, travellerTicketsHref } from "@/lib/portal/ticketingHrefs";
import type { TripFlights } from "./tripWords";
import { WayLink } from "./WayLink";

const SHOWN_AT_FIRST = 8;
/** As many names as the server sends. */
const MAX_NAMES = 50;
const META = "text-[length:var(--portal-meta-size)]";

type TravellerList = TripFlights["without"];
type HeadingRef = RefObject<HTMLHeadingElement | null>;

function PersonLink({ children, href, of }: { children: string; href: string; of: string }) {
  return (
    <Link
      aria-label={`${children} of ${of}`}
      className="flex min-h-11 items-center font-medium text-citius-blue hover:underline"
      href={href}
      prefetch={false}
    >
      {children}
    </Link>
  );
}

/** Travellers whose flight needs work, each with the way to their tickets and seats. */
function TravellersToHelp({
  children,
  headingRef,
  jobCardId,
  list: { count, travellers },
  title,
}: {
  /** Why, in a line; nothing when each name says it. */
  children: ReactNode;
  headingRef: HeadingRef;
  jobCardId: string;
  list: TravellerList;
  title: (count: number) => string;
}) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  // The button that showed the rest is gone: its place in the list is the first new name.
  useEffect(() => {
    if (all) {
      listRef.current?.children[SHOWN_AT_FIRST]?.querySelector("a")?.focus();
    }
  }, [all]);
  if (!count) {
    return null;
  }
  const shown = all ? travellers : travellers?.slice(0, SHOWN_AT_FIRST);
  const more = (travellers?.length ?? 0) - SHOWN_AT_FIRST;
  return (
    <section className="mt-7">
      <h4
        className="flex items-center gap-2 font-semibold text-brand-dark text-sm outline-none"
        ref={headingRef}
        tabIndex={-1}
      >
        <span aria-hidden className="size-2 shrink-0 rounded-full bg-portal-attention-mark" />
        {title(count)}
      </h4>
      {children || !travellers ? (
        <p className={`mt-1 max-w-prose text-pretty text-brand-muted ${META}`}>
          {children}
          {travellers
            ? null
            : " Their names are on the Travellers list, which your role does not include."}
        </p>
      ) : null}
      {shown ? (
        <ul className="mt-2 divide-y divide-brand-border" ref={listRef}>
          {shown.map(({ fullName, groupCode, id, isCancelled }) => (
            <li className="flex flex-wrap items-center gap-x-5 py-1 text-sm" key={id}>
              <p className="min-w-0 flex-1 basis-40 break-words py-1.5">
                <span className="font-medium text-brand-dark">{fullName}</span>
                <span className={`text-brand-muted ${META}`}> · {groupCode ?? "No group"}</span>
                {isCancelled ? (
                  <span className={`block text-brand-muted ${META}`}>
                    Ticket cancelled or seat released. Needs a new ticket to fly.
                  </span>
                ) : null}
              </p>
              <PersonLink href={travellerTicketsHref(jobCardId, fullName)} of={fullName}>
                Tickets
              </PersonLink>
              <PersonLink href={travellerSeatsHref(jobCardId, fullName)} of={fullName}>
                Seats
              </PersonLink>
            </li>
          ))}
        </ul>
      ) : null}
      {more > 0 && !all ? (
        <button
          className="portal-quiet-btn mt-1 text-sm!"
          onClick={() => setAll(true)}
          type="button"
        >
          Show {more} more
        </button>
      ) : null}
      {travellers && count > travellers.length && (all || more <= 0) ? (
        <p className={`mt-2 text-brand-muted ${META}`}>
          {travellers.length === MAX_NAMES
            ? `The first ${MAX_NAMES} by name.`
            : "The others are in groups you do not look after."}{" "}
          <WayLink href="/portal/travellers">See everyone in Traveller Master</WayLink>
        </p>
      ) : null}
    </section>
  );
}

/** The travellers whose seats and tickets name two flights of one day that do not connect. */
export function ClashingBookings({
  clashing,
  headingRef,
  jobCardId,
}: {
  clashing: TravellerList;
  headingRef: HeadingRef;
  jobCardId: string;
}) {
  return (
    <TravellersToHelp
      headingRef={headingRef}
      jobCardId={jobCardId}
      list={clashing}
      title={(count) =>
        count === 1
          ? "1 traveller has bookings that clash"
          : `${count.toLocaleString("en-IN")} travellers have bookings that clash`
      }
    >
      Seats or tickets put them on two flights of one day that don&apos;t connect, so their app
      shows neither. Change or cancel the one that is wrong.
    </TravellersToHelp>
  );
}

/** The travellers whose app shows no flight. */
export function WithoutFlight({
  headingRef,
  jobCardId,
  without,
}: {
  headingRef: HeadingRef;
  jobCardId: string;
  without: TravellerList;
}) {
  // Each has the reason under their name, and their PNR is right as it is.
  const isOnlyCancelled =
    without.travellers?.length === without.count &&
    without.travellers.every(({ isCancelled }) => isCancelled);
  return (
    <TravellersToHelp
      headingRef={headingRef}
      jobCardId={jobCardId}
      list={without}
      title={(count) =>
        count === 1
          ? "1 traveller has no flight"
          : `${count.toLocaleString("en-IN")} travellers have no flight`
      }
    >
      {isOnlyCancelled ? null : (
        <>
          Choose the flight on their PNR. <WayLink href={jobPnrsHref(jobCardId)}>Open PNRs</WayLink>
        </>
      )}
    </TravellersToHelp>
  );
}
