"use client";

import { api } from "@convex/_generated/api";
import { PORTAL_PERMISSIONS as P } from "@/lib/portal/constants";
import { useTrackedQuery } from "@/lib/portal/trackedConvexSubscriptions";
import { PaymentLinksSection } from "../../paymentLinks/PaymentLinksSection";
import type { PortalInvoiceListRow } from "../../workspace/portalViewTypes";
import { StatusBadge } from "../../workspace/portalWorkspaceListUi";
import { editedLine } from "../editedLine";
import { JobCardFact } from "../JobCardFact";
import { askedFact } from "../missingFact";
import {
  RecordBody,
  RecordHeader,
  RecordLoading,
  RecordMissing,
  RecordTitle,
} from "../RecordDocument";
import { MissingFactPrompt, RecordSection } from "../RecordSection";
import { RECORD_NAMES } from "../recordNames";
import type { RecordDocumentProps } from "../recordTypes";
import { listedRow, useSteadyRow } from "../useRecordRow";
import { invoiceActions, invoiceChips, missingFacts, paymentFacts } from "./invoiceRecordModel";

const { area: AREA, noun: NOUN } = RECORD_NAMES.invoice;

/** An invoice from the list, or read by itself when the list has not loaded it. */
export function InvoiceRecord({ id, workspace }: RecordDocumentProps) {
  const readable = Boolean(workspace.canFetch) && workspace.has(P.VIEW_FINANCE);
  const listed: PortalInvoiceListRow | undefined = listedRow(workspace.invoices, id);
  const read = useTrackedQuery(
    api.crm.finance.getInvoiceListRow,
    readable && !listed ? { invoiceId: id } : "skip"
  );
  const invoice = useSteadyRow<PortalInvoiceListRow>(listed ?? read);
  if (invoice === null || (workspace.canFetch && !readable)) {
    return <RecordMissing area={AREA} noun={NOUN} />;
  }
  if (!invoice) {
    return <RecordLoading area={AREA} noun={NOUN} />;
  }
  const { main, menu } = invoiceActions(invoice, workspace);
  const asked = askedFact([main, ...menu], missingFacts(invoice));
  return (
    <>
      <RecordHeader
        actions={menu}
        area={AREA}
        code={invoice.invoiceNumber}
        edited={editedLine(invoice.updatedAt)}
        main={main}
        noun={NOUN}
        state={<StatusBadge domain="invoice" status={invoice.status} />}
      />
      <RecordBody>
        <RecordTitle chips={invoiceChips(invoice)} title={invoice.invoiceNumber} />
        <div className="mt-6">
          <MissingFactPrompt asked={asked} />
          <RecordSection
            facts={[
              { id: "client", label: "Client", value: invoice.clientName },
              {
                id: "job",
                label: "Job Card",
                value: <JobCardFact has={workspace.has} row={invoice} />,
              },
            ]}
            title="Invoice"
          />
          <RecordSection facts={paymentFacts(invoice)} title="Payment" />
          <PaymentLinksSection id={id} invoice={invoice} key={id} />
        </div>
      </RecordBody>
    </>
  );
}
