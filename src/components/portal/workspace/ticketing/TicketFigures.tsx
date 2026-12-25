import Link from "next/link";
import { PortalFigureStrip } from "@/components/portal/PortalFigureStrip";
import type { PortalTicketDashboardSummary } from "../portalViewTypes";
import {
  ATTENTION_STATUSES,
  COUNTED_LISTS,
  countedListUrl,
  type DateRange,
  pnrListUrl,
  ticketListUrl,
} from "./ticketingLinks";

/** Stands where a total is not counted yet. Such a total is never written as 0. */
const NOT_COUNTED = "–";

function amount(value: number | undefined) {
  return (value ?? 0).toLocaleString("en-IN");
}

/** Ticket and PNR totals. Each one leads to the list it counts, for the same dates. */
export function TicketFigures({
  dateRange,
  summary,
}: {
  dateRange: DateRange;
  /** Undefined holds the strip's place while the totals load. */
  summary: PortalTicketDashboardSummary | undefined;
}) {
  const counted = summary?.aggregateCoverage?.complete !== false;
  const total = (value: number | undefined) => (counted ? amount(value) : NOT_COUNTED);
  const figure = (value: number | undefined) => (summary ? total(value) : null);
  return (
    <PortalFigureStrip
      figures={[
        ...COUNTED_LISTS.map((list) => ({
          href: countedListUrl(list, dateRange),
          label: list.label,
          value: figure(summary?.[list.total]),
        })),
        {
          href: pnrListUrl(dateRange),
          label: "Seats issued",
          outOf: counted ? amount(summary?.totalSeats) : undefined,
          value: figure(summary?.issuedSeats),
        },
      ]}
      footer={
        <>
          <span className="flex items-baseline gap-1.5 text-brand-muted">
            Attention
            {summary ? (
              <span className="font-medium text-brand-dark tabular-nums">
                {total(summary.attention)}
              </span>
            ) : null}
          </span>
          <span className="flex flex-wrap items-center gap-x-5">
            {ATTENTION_STATUSES.map(({ label, status }) => (
              <Link
                className="inline-flex min-h-9 items-center text-citius-blue underline-offset-2 hover:underline max-md:min-h-11"
                href={ticketListUrl(dateRange, { ticketStatus: status })}
                key={status}
                prefetch={false}
              >
                {label}
              </Link>
            ))}
          </span>
        </>
      }
      label="Ticket totals"
    />
  );
}
