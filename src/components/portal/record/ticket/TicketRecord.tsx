"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalTicketListRow } from "../../workspace/portalViewTypes";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { PnrCode } from "../../workspace/ticketing/ticketList/PnrCode";
import { editedLine } from "../editedLine";
import { askedFact } from "../missingFact";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { RecordJobCard } from "../RecordParts";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import {
  missingFacts,
  ticketActions,
  ticketChips,
  ticketFacts,
  travelDateFacts,
} from "./ticketRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.ticket;

/** A ticket from the list, or read by itself when the list has not loaded it. */
export function TicketRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_TICKETING);
  const listed: PortalTicketListRow | undefined =
    listedRow(workspace.tickets, id) ?? listedRow(workspace.ticketDashboard?.preview, id);
  const read = useTrackedQuery(
    api.crm.ticketing.getTicketListRow,
    readable && !listed ? { ticketId: id } : "skip"
  );
  const ticket = useSteadyRow<PortalTicketListRow>(listed ?? read);
  if (ticket === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return ticket ? (
    <TicketDocument ticket={ticket} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function TicketDocument({
  ticket,
  workspace,
}: {
  ticket: PortalTicketListRow;
  workspace: RecordWorkspace;
}) {
  const { main, menu } = ticketActions(ticket, workspace);
  const asked = askedFact([main, ...menu], missingFacts(ticket));
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={ticket.ticketNumber || "No ticket number"}
        edited={editedLine(ticket.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="ticketing" status={ticket.ticketStatus} />}
      />
      <RecordBody>
        <RecordTitle chips={ticketChips(ticket)} title={ticket.travellerName || "Unassigned"} />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          <RecordSection facts={ticketFacts(ticket)} title="Ticket" />
          <RecordSection
            facts={[
              {
                id: "pnr",
                label: "PNR",
                value: ticket.pnrCode ? <PnrCode code={ticket.pnrCode} /> : "",
              },
              { id: "airline", label: "Airline", value: ticket.airline },
              { id: "route", label: "Route", value: ticket.route },
              ...travelDateFacts(ticket, workspace),
            ]}
            title="Flight"
          />
          <RecordSection
            facts={[
              { id: "traveller", label: "Traveller", value: ticket.travellerName || "Unassigned" },
              {
                id: "job",
                label: "Job Card",
                value: (
                  <RecordJobCard
                    code={ticket.jobCode}
                    id={ticket.jobCardId}
                    linked={workspace.has(P.VIEW_JOB_CARDS)}
                  />
                ),
              },
              {
                id: "series",
                label: "Travel in Series",
                value: ticket.travelBatchReference || ticket.travelBatchCode,
              },
            ]}
            title="Traveller"
          />
        </div>
      </RecordBody>
    </>
  );
}
