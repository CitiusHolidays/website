"use client";

import { Check, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ShortText } from "@/components/portal/ShortText";
import { buildDashboardListUrl, buildJobCardHref } from "@/lib/portal/dashboardLinks";
import { shortDestination } from "@/lib/portal/shortText";
import { HomeEmptyLine, HomeMore, HomeSection } from "./HomeSection";
import {
  formatCount,
  formatTotal,
  HOME_ROWS,
  leavesInText,
  shortDay,
  shortWeekday,
} from "./homeFormat";

/** What a group needs before it leaves, in the words for what is still missing. */
const NEEDS = [
  { id: "visas", left: "visas to approve" },
  { id: "rooming", left: "without a room" },
  { id: "tickets", left: "tickets to issue" },
];

function DepartureNote({ children, done = false }) {
  const Mark = done ? Check : CircleAlert;
  return (
    <li
      className={`flex items-start gap-2 text-sm ${done ? "text-portal-success" : "text-portal-attention"}`}
    >
      <Mark
        aria-hidden
        className={`mt-0.5 shrink-0 ${done ? "" : "text-portal-attention-mark"}`}
        size={16}
      />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** Only what is still missing; one green line when nothing is. A cut count says so either way. */
function DepartureProgress({ progress }) {
  const { complete, travellers } = progress;
  if (!travellers) {
    return <DepartureNote>No travellers added yet</DepartureNote>;
  }
  const missing = NEEDS.filter(({ id }) => travellers > progress[id]);
  if (!missing.length) {
    return (
      <DepartureNote done>
        Visas, rooms and tickets done
        {complete ? null : ` for the first ${formatCount(travellers)}`}
      </DepartureNote>
    );
  }
  return missing.map(({ id, left }) => (
    <DepartureNote key={id}>
      {formatTotal(travellers - progress[id], complete)} of {formatTotal(travellers, complete)}{" "}
      {left}
    </DepartureNote>
  ));
}

/** Code, place and size in one line, the place shortened with its whole name behind it. */
function DepartureFacts({ departure }) {
  const destination = shortDestination(departure.destination);
  return (
    <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
      {departure.jobCode}
      {destination.short ? (
        <>
          {" · "}
          <ShortText {...destination} />
        </>
      ) : null}
      {` · ${formatCount(departure.pax)} pax`}
    </p>
  );
}

function DepartureCard({ departure, today }) {
  const { progress, tourManagerName } = departure;
  return (
    <li className="relative min-w-0 rounded-xl border border-brand-border p-4">
      <p className="flex items-baseline justify-between gap-2">
        <span className="font-heading font-semibold text-base text-brand-dark">
          {shortWeekday(departure.travelStartDate)} {shortDay(departure.travelStartDate)}
        </span>
        <span className="text-[length:var(--portal-meta-size)] text-brand-muted">
          <ShortText {...leavesInText(departure.travelStartDate, today)} />
        </span>
      </p>
      <Link
        className="mt-2 block font-medium text-brand-dark text-sm hover:text-citius-blue hover:underline max-sm:after:absolute max-sm:after:inset-0"
        href={buildJobCardHref(departure.id)}
        prefetch={false}
      >
        {departure.clientName}
      </Link>
      <DepartureFacts departure={departure} />
      {tourManagerName ? null : (
        <p className="mt-0.5 text-[length:var(--portal-meta-size)] text-brand-muted">
          No tour manager yet
        </p>
      )}
      {progress ? (
        <ul className="mt-3 space-y-1.5">
          <DepartureProgress progress={progress} />
        </ul>
      ) : null}
    </li>
  );
}

/** The next groups to leave, side by side, each with what is still missing. */
export function HomeDepartures({ data, today }) {
  const [expanded, setExpanded] = useState(false);
  if (!data.total) {
    return <HomeEmptyLine>No group leaves in the next 30 days.</HomeEmptyLine>;
  }
  const rows = expanded ? data.rows : data.rows.slice(0, HOME_ROWS);
  const total = formatTotal(data.total, data.complete);
  const rest = data.rows.length - HOME_ROWS;
  return (
    <HomeSection
      // The rest opens in place: the Job Cards page is neither cut to these days nor in their order.
      aside={
        <div className="flex flex-wrap items-baseline gap-x-4 text-[length:var(--portal-meta-size)] text-brand-muted">
          {data.complete === false || data.total > data.rows.length
            ? `${rows.length} of ${total} shown`
            : null}
          {rest > 0 ? (
            <HomeMore
              expanded={expanded}
              label={expanded ? "Show fewer" : `Show ${rest} more`}
              onClick={() => setExpanded(!expanded)}
            />
          ) : null}
          <HomeMore href={buildDashboardListUrl({ view: "job-cards" })} label="All Job Cards" />
        </div>
      }
      count={total}
      title="Leaving in the next 30 days"
    >
      <ul className="mt-4 grid gap-3 md:grid-cols-3">
        {rows.map((departure) => (
          <DepartureCard departure={departure} key={departure.id} today={today} />
        ))}
      </ul>
    </HomeSection>
  );
}
