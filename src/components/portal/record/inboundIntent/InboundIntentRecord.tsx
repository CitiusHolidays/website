"use client";

import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useEffect, useEffectEvent, useState } from "react";
import { formatDisplayDate } from "@/lib/formatDate";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { describeSacredBharatIntentContext } from "@/lib/sacredBharat/inboundIntent";
import { InboundLeadTriage } from "../../workspace/inboundLeads/InboundLeadTriage";
import {
  INBOUND_LEAD_COLUMNS,
  type InboundLeadRow,
} from "../../workspace/inboundLeads/inboundLeadColumns";
import { recordedOutcomeCopy } from "../../workspace/inboundLeads/inboundLeadPresentation";
import { Badge } from "../../workspace/portalWorkspaceListUi";
import { Missing } from "../../workspace/queryList/QueryCells";
import { columnFacts } from "../columnFacts";
import { editedLine } from "../editedLine";
import { RecordGate } from "../ListRecord";
import { RecordBody, RecordHeader, RecordTitle } from "../RecordDocument";
import { type RecordFact, RecordSection } from "../RecordSection";
import { useRecordFrame } from "../recordDrawerContext";
import { listedRow } from "../useRecordRow";

const AREA = "Inbound Leads";
const NOUN = "lead";
const STATUS_TONES = { converted: "green", dismissed: "gray", pending: "blue" };

/** A lead from outside, with the forms that turn it into a Sales Query or dismiss it. */
export function InboundIntentRecord({
  id,
  rows,
}: {
  id: string;
  rows: readonly InboundLeadRow[] | undefined;
}) {
  const listed = listedRow(rows, id);
  const read = useTrackedQuery(
    api.crm.inboundQueryIntents.getForSales,
    // SAFETY: the server checks that the address names a lead before it reads one.
    listed ? "skip" : { intentId: id as Id<"inboundQueryIntents"> }
  );
  return (
    <RecordGate<InboundLeadRow>
      area={AREA}
      noun={NOUN}
      readable
      row={listed ?? (read && { ...read, id: read._id })}
      workspace={{ canFetch: true }}
    >
      {(lead) => <InboundLeadDocument lead={lead} />}
    </RecordGate>
  );
}

function enquiryFacts(lead: InboundLeadRow): RecordFact[] {
  const missing = <Missing>Not provided</Missing>;
  const sacredContext = describeSacredBharatIntentContext(lead.sacredBharatContext)?.label;
  return [
    ...columnFacts(INBOUND_LEAD_COLUMNS, lead, ["destination", "source", "received"]),
    { id: "mobile", label: "Mobile", value: lead.contactMobile || missing },
    { id: "email", label: "Email", value: lead.contactEmail || missing, wide: true },
    ...(sacredContext
      ? [{ id: "sacred", label: "Sacred planning context", value: sacredContext, wide: true }]
      : []),
    { id: "notes", label: "Notes", value: lead.notes || missing, wide: true },
  ];
}

function InboundLeadDocument({ lead }: { lead: InboundLeadRow }) {
  const [message, setMessage] = useState("");
  const frame = useRecordFrame();
  // The button that converted or dismissed the lead goes away with its form.
  const keepFocus = useEffectEvent(() => frame?.keepFocus());
  const pending = lead.status === "pending";
  useEffect(() => {
    if (!pending) {
      keepFocus();
    }
  }, [pending]);
  return (
    <>
      <RecordHeader
        area={AREA}
        code={lead.clientName}
        edited={editedLine(lead.triagedAt) ?? `Received ${formatDisplayDate(lead.createdAt)}`}
        noun={NOUN}
        state={
          <Badge
            label={<span className="capitalize">{lead.status}</span>}
            tone={STATUS_TONES[lead.status]}
          />
        }
      />
      <RecordBody>
        <RecordTitle title={lead.clientName} />
        <p
          aria-live="polite"
          className="mt-3 font-medium text-portal-success text-sm empty:hidden"
          role="status"
        >
          {message}
        </p>
        {pending ? null : (
          <p className="mt-3 text-brand-muted text-sm">{recordedOutcomeCopy(lead)}</p>
        )}
        <div className="mt-6">
          <RecordSection facts={enquiryFacts(lead)} title="Enquiry" />
          {pending ? <InboundLeadTriage lead={lead} onDone={setMessage} /> : null}
        </div>
      </RecordBody>
    </>
  );
}
