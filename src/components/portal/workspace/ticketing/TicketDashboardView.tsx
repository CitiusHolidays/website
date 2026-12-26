"use client";

import Link from "next/link";
import { useEffect } from "react";
import { DashboardCoverageNotice } from "@/components/portal/dashboard/DashboardCoverageNotice";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import type { TicketDashboardViewProps } from "../portalViewTypes";
import { Panel } from "../portalWorkspaceListUi";
import { TicketFigures } from "./TicketFigures";
import { ticketListUrl } from "./ticketingLinks";
import { TicketTable } from "./ticketList/TicketTable";

/** The most tickets the server sends here. */
const NEWEST_TICKETS = 8;

export function TicketDashboardView({
  dateRange,
  summary,
  previewFiltered = false,
  ...table
}: TicketDashboardViewProps) {
  useEffect(() => {
    if (summary) {
      reportPortalDestinationReady("/portal/ticketing");
    }
  }, [summary]);

  return (
    <div className="space-y-5">
      <DashboardCoverageNotice coverage={summary?.aggregateCoverage} />
      <TicketFigures dateRange={dateRange} summary={summary} />
      <Panel
        action={
          <Link
            className="portal-quiet-btn -mt-1.5"
            href={ticketListUrl(dateRange)}
            prefetch={false}
          >
            All tickets
          </Link>
        }
        title="Newest tickets"
      >
        <TicketTable
          {...table}
          columnsId="ticketing-newest"
          filtersActive={previewFiltered}
          loadingRows={NEWEST_TICKETS}
          rows={summary?.preview}
        />
      </Panel>
    </div>
  );
}
