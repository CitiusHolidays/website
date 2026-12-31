"use client";

import { ChevronDown } from "lucide-react";
import { useId } from "react";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { useActiveLocalReferenceDate } from "@/components/portal/workspace/usePortalReferenceClock";
import { Button } from "@/components/ui/application-button";
import { buildFigureHref } from "@/lib/portal/dashboardLinks";
import {
  type DueSoonAnswer,
  type DueSoonRow,
  dueDay,
  fullInr,
  shortInr,
} from "@/lib/portal/portalNavDueSoon";
import {
  PORTAL_DUE_SOON_SECTION,
  updatePortalNavPreference,
} from "@/lib/portal/portalNavPersistence";
import { PortalMenuLink } from "./PortalMenuLink";
import { useDueSoon } from "./useDueSoon";
import { usePortalNavPreferences } from "./usePortalNavPreferences";

const LOADING_ROWS = ["first", "second", "third"];
/** Stands in when the first read did not arrive. */
const NOT_READ: DueSoonAnswer = {
  complete: false,
  gaps: [],
  moreExist: false,
  rows: [],
  sources: [],
};
/** The lists that hold everything behind "5+", by the kind of work a person is shown here. */
const WHOLE_LISTS = {
  departures: { href: buildFigureHref("departures30d"), label: "Departures" },
  invoices: { href: buildFigureHref("outstanding"), label: "Unpaid invoices" },
  queries: { href: buildFigureHref("activeQueries"), label: "Open queries" },
};
const WHAT = { departure: "Departure", query: "Query" };

function dueParts(row: DueSoonRow, today: string, roomy: boolean) {
  const day = dueDay(row.date, today);
  const due = row.overdue ? `Overdue, ${day}` : day;
  if (row.kind === "invoice") {
    const full = `Invoice ${row.code}, ${fullInr(row.balanceAmount)}`;
    return { due, full, what: roomy ? full : `Invoice, ${shortInr(row.balanceAmount)}` };
  }
  const what = [WHAT[row.kind], row.destination].filter(Boolean).join(" · ");
  return { due, full: what, what };
}

function DueSoonItem({
  onNavigate,
  roomy,
  row,
  today,
}: {
  onNavigate?: () => void;
  roomy: boolean;
  row: DueSoonRow;
  today: string;
}) {
  const { due, full, what } = dueParts(row, today, roomy);
  const name = row.clientName || row.code;
  // A place name may be cut short. An amount may not, so there the day drops to its own line.
  const amount = row.kind === "invoice";
  return (
    <li>
      <PortalTooltip content={`${name}, ${full}, ${due}`}>
        <PortalMenuLink
          className="block min-h-11 rounded-lg px-3 py-1.5 transition-colors hover:bg-brand-dark/5 lg:px-2.5"
          href={row.href}
          onClick={onNavigate}
        >
          <span className="block truncate font-medium text-brand-dark text-sm">{name}</span>
          <span
            className={`flex justify-between gap-x-3 text-brand-muted text-xs ${amount ? "flex-wrap" : ""}`}
          >
            <span className={amount ? "tabular-nums" : "min-w-0 truncate"}>{what}</span>{" "}
            <span
              className={`shrink-0 tabular-nums ${row.overdue ? "font-medium text-portal-attention" : ""}`}
            >
              {due}
            </span>
          </span>
        </PortalMenuLink>
      </PortalTooltip>
    </li>
  );
}

/** Never hidden with the rows: a list that lacks work must not pass for a whole one. */
function unfinishedNote({ complete, rows }: DueSoonAnswer) {
  if (complete) {
    return null;
  }
  return rows.length > 0 ? "Some work may be missing here." : "This list could not be completed.";
}

/** "5+" when more is due than the list reads, and nothing for a list that never found any. */
function dueSoonCount({ complete, moreExist, rows }: DueSoonAnswer) {
  if (rows.length === 0 && !complete) {
    return null;
  }
  return `${rows.length}${moreExist ? "+" : ""}`;
}

/** One row with how much is due. It is as high before the answer as after it, so nothing below moves. */
function DueSoonToggle({
  answer,
  controls,
  onToggle,
  open,
}: {
  answer: DueSoonAnswer | undefined;
  controls: string;
  onToggle: () => void;
  open: boolean;
}) {
  const overdue = answer?.rows.some((row) => row.overdue);
  return (
    <Button
      aria-controls={open ? controls : undefined}
      aria-expanded={open}
      className="portal-nav-link flex min-h-11 w-full items-center gap-2 rounded-lg ps-3 pe-3.5 text-left font-medium text-brand-muted text-xs transition-colors hover:bg-brand-dark/5 hover:text-brand-dark lg:pointer-fine:min-h-8 lg:ps-2.5 lg:pe-2"
      onClick={onToggle}
      type="button"
    >
      Due soon{" "}
      {answer ? <span className="text-brand-dark tabular-nums">{dueSoonCount(answer)}</span> : null}
      {overdue ? (
        <span className="size-1.5 shrink-0 rounded-full bg-portal-attention-mark">
          <span className="sr-only">something is overdue</span>
        </span>
      ) : null}
      <ChevronDown
        aria-hidden="true"
        className={`ms-auto shrink-0 transition-transform duration-150 ease-[var(--portal-ease-out)] [html[data-portal-input=key]_&]:transition-none! ${open ? "rotate-180" : ""}`}
        size={16}
      />
    </Button>
  );
}

function DueSoonRows({
  answer,
  onNavigate,
  roomy,
  today,
}: {
  answer: DueSoonAnswer | undefined;
  onNavigate?: () => void;
  roomy: boolean;
  today: string;
}) {
  if (!answer) {
    return (
      <div aria-hidden="true">
        {LOADING_ROWS.map((row) => (
          <div className="flex h-12 flex-col justify-center gap-2 px-3 lg:px-2.5" key={row}>
            <div className="h-3 w-32 rounded bg-brand-dark/5" />
            <div className="h-2.5 w-20 rounded bg-brand-dark/5" />
          </div>
        ))}
      </div>
    );
  }
  if (answer.rows.length === 0) {
    return answer.complete ? (
      <p className="px-3 text-brand-muted text-sm lg:px-2.5">Nothing due</p>
    ) : null;
  }
  return (
    <ul>
      {answer.rows.map((row) => (
        <DueSoonItem key={row.id} onNavigate={onNavigate} roomy={roomy} row={row} today={today} />
      ))}
    </ul>
  );
}

/** The way to the rest, when more is due than the rows here show. */
function DueSoonWholeLists({
  answer,
  onNavigate,
}: {
  answer: DueSoonAnswer | undefined;
  onNavigate?: () => void;
}) {
  return answer?.moreExist ? (
    <div className="flex flex-wrap items-center gap-x-3 px-3 text-xs lg:px-2.5">
      <span className="text-brand-muted">See all:</span>
      {answer.sources.map((source) => (
        <PortalMenuLink
          className="inline-flex min-h-11 items-center font-medium text-citius-blue underline-offset-2 hover:underline lg:pointer-fine:min-h-8"
          href={WHOLE_LISTS[source].href}
          key={source}
          onClick={onNavigate}
          waitsForIntent
        >
          {WHOLE_LISTS[source].label}
        </PortalMenuLink>
      ))}
    </div>
  ) : null;
}

/**
 * The few departures, queries and unpaid invoices that come next, behind one row that stays open or
 * closed as the person left it. The list is read now and then, not live, and only while this is
 * mounted, open or not, so mount it only where it is on screen. `roomy` is the phone sheet, which has
 * the width for full amounts.
 */
export function PortalNavDueSoon({
  onNavigate,
  roomy = false,
}: {
  onNavigate?: () => void;
  roomy?: boolean;
}) {
  const today = useActiveLocalReferenceDate(true);
  const held = useDueSoon(today);
  const { expandedSections } = usePortalNavPreferences();
  const rowsId = useId();
  const answer = held.answer ?? (held.failed ? NOT_READ : undefined);
  if (held.answer?.sources.length === 0) {
    return null;
  }
  const open = expandedSections.has(PORTAL_DUE_SOON_SECTION);
  const note = answer ? unfinishedNote(answer) : null;
  const toggle = () => {
    const next = new Set(expandedSections);
    if (!next.delete(PORTAL_DUE_SOON_SECTION)) {
      next.add(PORTAL_DUE_SOON_SECTION);
    }
    updatePortalNavPreference("expandedSections", next);
  };
  return (
    <section aria-label="Due soon" className="mt-5">
      <DueSoonToggle answer={answer} controls={rowsId} onToggle={toggle} open={open} />
      {note ? (
        <p className="px-3 pb-1 text-brand-muted text-xs leading-5 lg:px-2.5">{note}</p>
      ) : null}
      {open ? (
        <div id={rowsId}>
          <DueSoonRows answer={answer} onNavigate={onNavigate} roomy={roomy} today={today} />
          <DueSoonWholeLists answer={answer} onNavigate={onNavigate} />
        </div>
      ) : null}
    </section>
  );
}
