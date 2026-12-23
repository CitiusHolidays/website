// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import Link from "next/link";
import { type RefObject, useEffect, useRef, useState } from "react";
import type { TripFlights } from "./tripWords";
import { WayLink } from "./WayLink";

const SHOWN_AT_FIRST = 8;
/** As many names as the server sends. */
const MAX_NAMES = 50;
const META = "text-[length:var(--portal-meta-size)]";

/** The travellers whose app shows no flight, each with the way to their own record. */
export function WithoutFlight({
  grouped,
  headingRef,
  without,
}: {
  /** The trip has groups, so a traveller can be put in another. */
  grouped: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  without: TripFlights["without"];
}) {
  const [all, setAll] = useState(false);
  const listRef = useRef<HTMLUListElement>(null);
  // The button that showed the rest is gone: its place in the list is the first new name.
  useEffect(() => {
    if (all) {
      listRef.current?.children[SHOWN_AT_FIRST]?.querySelector("a")?.focus();
    }
  }, [all]);
  const { count, travellers } = without;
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
        {count === 1
          ? "1 traveller has no flight"
          : `${count.toLocaleString("en-IN")} travellers have no flight`}
      </h4>
      <p className={`mt-1 max-w-prose text-pretty text-brand-muted ${META}`}>
        {travellers
          ? `Their app shows none.${grouped ? " Open one to change their group." : ""}`
          : "Their app shows none. Their names are on the Travellers list, which your role does not include."}
      </p>
      {shown ? (
        <ul className="mt-2 divide-y divide-brand-border" ref={listRef}>
          {shown.map(({ fullName, groupCode, id }) => (
            <li key={id}>
              <Link
                className="group flex min-h-11 items-center justify-between gap-4 py-2 text-sm"
                href={`/portal/travellers?open=traveller&id=${encodeURIComponent(id)}`}
                prefetch={false}
              >
                <span className="min-w-0 break-words font-medium text-brand-dark group-hover:text-citius-blue group-hover:underline">
                  {fullName}
                </span>
                <span className={`shrink-0 text-brand-muted ${META}`}>
                  {groupCode ?? "No group"}
                </span>
              </Link>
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
