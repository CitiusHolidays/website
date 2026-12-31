"use client";

import Link from "next/link";
import { useState } from "react";
import { buildUrgentActionHref } from "@/lib/portal/dashboardLinks";
import { recordHrefFor } from "@/lib/portal/notificationPaths";
import { HomeQueueList, HomeQueueRow } from "./HomeQueue";
import { HomeEmptyLine, HomeSection } from "./HomeSection";
import { formatCount, formatTotal, HOME_ROWS, plural, waitingText } from "./homeFormat";
import { formatRelativeTime } from "./utils";

/** Follow-ups that have no block of their own on this home. */
export function HomeAttention({ complete, items, today }) {
  const [expanded, setExpanded] = useState(false);
  if (!items.length) {
    return null;
  }
  // These come from several lists, so no one page holds them all: the rest opens here.
  const link =
    items.length > HOME_ROWS
      ? { all: "follow-ups", expanded, onClick: () => setExpanded(!expanded) }
      : null;
  return (
    <HomeSection
      count={formatTotal(items.length, complete)}
      link={link}
      title="Also needs attention"
    >
      <HomeQueueList>
        {items.slice(0, expanded ? items.length : HOME_ROWS).map((item) => (
          <HomeQueueRow
            href={buildUrgentActionHref(item)}
            key={`${item.entityType}-${item.entityId}`}
            remark={waitingText(item.createdAt, today)}
            title={item.label}
          />
        ))}
      </HomeQueueList>
    </HomeSection>
  );
}

/** Each queue this person can open, with how much is in it. An empty queue is left out. */
export function HomeQueues({
  empty = "Your follow-up queues are clear.",
  note,
  rows,
  title = "Follow-up queues",
}) {
  const filled = rows.filter((row) => row.value > 0 || row.partial);
  if (!rows.length) {
    return null;
  }
  if (!filled.length) {
    return <HomeEmptyLine>{empty}</HomeEmptyLine>;
  }
  return (
    <HomeSection note={note} title={title}>
      <ul className="mt-2 divide-y divide-brand-border">
        {filled.map((row) => (
          <li key={row.label}>
            <Link
              className="group flex min-h-11 items-center justify-between gap-4 text-sm"
              href={row.href}
              prefetch={false}
            >
              <span className="text-brand-dark group-hover:text-citius-blue group-hover:underline">
                {row.label}
              </span>
              <span className="font-medium text-brand-dark tabular-nums">
                {formatTotal(row.value, !row.partial)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}

const CHANGE_LINE = "grid gap-x-4 gap-y-0.5 py-2.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)_auto]";

/** A link to the record that changed, or plain text when it is gone or has no page for this person. */
function ChangeLine({ children, href }) {
  return href ? (
    <Link className={`group ${CHANGE_LINE}`} href={href} prefetch={false}>
      {children}
    </Link>
  ) : (
    <div className={CHANGE_LINE}>{children}</div>
  );
}

const changeHref = (row, access) =>
  row.action === "deleted" ? null : recordHrefFor({ ...row, title: "" }, access);

/** What other people changed, as plain sentences under the name of who did it. */
export function HomeChanges({ access, rows }) {
  if (!rows.length) {
    return <HomeEmptyLine>Nothing has changed in this period.</HomeEmptyLine>;
  }
  return (
    <HomeSection link={{ all: "activity", href: "/portal/activity" }} title="What has changed">
      <ul className="mt-2 divide-y divide-brand-border">
        {rows.slice(0, 5).map((row) => (
          <li key={row.id}>
            <ChangeLine href={changeHref(row, access)}>
              <span className="font-medium text-brand-dark">{row.actorName || "Citius"}</span>
              <span className="text-brand-dark group-hover:text-citius-blue group-hover:underline">
                {row.message}
              </span>
              <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
                {formatRelativeTime(row.createdAt)}
              </span>
            </ChangeLine>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}

const LOAD_WORDS = {
  busy: { className: "text-portal-attention", text: "Busy" },
  normal: { className: "text-brand-muted", text: "Normal" },
  overloaded: { className: "font-medium text-portal-attention", text: "Overloaded" },
};

/** Average open work per person in each role, the fullest first. */
export function HomeWorkload({ fromNewest, rows }) {
  if (!rows.length) {
    return null;
  }
  return (
    <HomeSection
      link={{ href: "/portal/team", label: "Team" }}
      note={`Average open items per person${fromNewest ? `, counting only the newest ${fromNewest} queries and the newest ${fromNewest} job cards` : ""}`}
      title="Team workload"
    >
      <ul className="mt-2 divide-y divide-brand-border">
        {rows.map((row) => (
          <li className="flex min-h-11 items-center gap-4 text-sm" key={row.role}>
            <span className="min-w-0 flex-1 text-brand-dark">{row.role}</span>
            <span className="text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {plural(row.staffCount, "person", "people")}
            </span>
            <span
              className={`w-20 text-right text-[length:var(--portal-meta-size)] ${LOAD_WORDS[row.severity].className}`}
            >
              {LOAD_WORDS[row.severity].text}
            </span>
            <span className="w-8 text-right font-medium text-brand-dark tabular-nums">
              {formatCount(row.averageLoad)}
            </span>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
