"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import type { PortalPnrListRow } from "../../workspace/portalViewTypes";
import { BookingBadge } from "../../workspace/ticketing/BookingBadge";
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
import { RecordJobCard, RecordRows } from "../RecordParts";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps, RecordWorkspace } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import { missingFacts, pnrActions, pnrChips, pnrFlights } from "./pnrRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.pnr;

/**
 * A booking with its seats, its Job Card and the imported flights it covers. Read by itself when the
 * list has not loaded it.
 */
export function PnrRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_TICKETING);
  const listed: PortalPnrListRow | undefined = listedRow(workspace.pnrs, id);
  const read = useTrackedQuery(
    api.crm.ticketing.getPnrListRow,
    readable && !listed ? { pnrId: id } : "skip"
  );
  const pnr = useSteadyRow<PortalPnrListRow>(listed ?? read);
  if (pnr === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  return pnr ? (
    <PnrDocument pnr={pnr} workspace={workspace} />
  ) : (
    <RecordLoading area={AREA} noun={NOUN} />
  );
}

function PnrDocument({ pnr, workspace }: { pnr: PortalPnrListRow; workspace: RecordWorkspace }) {
  const { main, menu } = pnrActions(pnr, workspace);
  const asked = askedFact([main, ...menu], missingFacts(pnr));
  const state = pnr.status ? (
    <BookingBadge
      codes={[pnr.pnrCode]}
      issuedSeats={pnr.issuedSeats ?? 0}
      state={pnr.status}
      totalSeats={pnr.totalSeats ?? 0}
    />
  ) : null;
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={pnr.pnrCode}
        edited={editedLine(pnr.updatedAt)}
        main={main}
        noun={NOUN}
        state={state}
      />
      <RecordBody>
        <RecordTitle chips={pnrChips(pnr)} title={pnr.pnrCode} />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          <RecordSection
            facts={[
              { id: "pnr", label: "PNR", value: <PnrCode code={pnr.pnrCode} /> },
              { id: "status", label: "Status", value: state },
              { id: "airline", label: "Airline", value: pnr.airline },
              { id: "route", label: "Route", value: pnr.route },
              { id: "fare", label: "Fare", value: pnr.fareType },
              {
                id: "seats",
                label: "Seats issued",
                value: `${pnr.issuedSeats ?? 0}/${pnr.totalSeats ?? 0}`,
              },
            ]}
            title="Booking"
          />
          <RecordSection
            facts={[
              {
                id: "job",
                label: "Job Card",
                value: (
                  <RecordJobCard
                    code={pnr.jobCode}
                    id={pnr.jobCardId}
                    linked={workspace.has(P.VIEW_JOB_CARDS)}
                  />
                ),
              },
              { id: "client", label: "Client", value: pnr.clientName },
            ]}
            title="Job"
          />
          <PnrFlights pnr={pnr} workspace={workspace} />
        </div>
      </RecordBody>
    </>
  );
}

function PnrFlights({ pnr, workspace }: { pnr: PortalPnrListRow; workspace: RecordWorkspace }) {
  const flights = pnrFlights(pnr, workspace.flightItinerary);
  if (flights.length === 0) {
    return null;
  }
  return (
    <RecordSection title="Flights">
      <RecordRows>
        {flights.map((flight) => (
          <li className="portal-record-row" key={flight.id}>
            <span className="min-w-0 truncate text-brand-dark">{flight.title}</span>
            <span className="shrink-0 text-[length:var(--portal-meta-size)] text-brand-muted tabular-nums">
              {[flight.when, flight.times].filter(Boolean).join(", ")}
            </span>
          </li>
        ))}
      </RecordRows>
    </RecordSection>
  );
}
