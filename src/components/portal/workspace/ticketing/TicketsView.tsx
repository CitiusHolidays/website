"use client";

import { useEffect } from "react";
import { markPortalNavigationFirstContent } from "@/lib/portal/navigationPerformance";
import { reportPortalDestinationReady } from "@/lib/portal/portalDestinationReady";
import type { TicketsViewProps } from "../portalViewTypes";
import { TicketTable } from "./ticketList/TicketTable";

/** One table page, so the list keeps its size when the rows arrive. */
const LOADING_ROWS = 25;

export function TicketsView({ loading = false, ...table }: TicketsViewProps) {
  const { rows } = table;
  useEffect(() => {
    if (!loading) {
      reportPortalDestinationReady("/portal/tickets");
      markPortalNavigationFirstContent("tickets", rows?.length ? "row" : "empty");
    }
  }, [loading, rows]);

  return <TicketTable {...table} columnsId="tickets" loadingRows={LOADING_ROWS} />;
}
