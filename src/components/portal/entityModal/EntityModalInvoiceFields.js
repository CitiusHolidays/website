"use client";

import { Input } from "@/components/portal/PortalModalForm";
import { EntityModalJobCardField } from "./EntityModalJobCardField";

export function EntityModalInvoiceFields({
  modal,
  form,
  updateForm,

  jobCards,

  handleJobCardSelect,
}) {
  return (
    <>
      {modal === "invoice" && (
        <>
          <EntityModalJobCardField
            form={form}
            handleJobCardSelect={handleJobCardSelect}
            jobCards={jobCards}
          />
          <Input
            formField="invoiceNumber"
            label="Invoice Number"
            onChange={updateForm}
            required
            value={form.invoiceNumber}
          />
          <Input
            formField="expectedAmount"
            label="Expected Amount"
            onChange={updateForm}
            type="number"
            value={form.expectedAmount}
          />
          <Input
            formField="receivedAmount"
            help="Rupees paid on a payment link are added here automatically. Do not add them yourself."
            label="Received Amount"
            onChange={updateForm}
            type="number"
            value={form.receivedAmount}
          />
          <Input
            formField="dueDate"
            label="Due Date"
            onChange={updateForm}
            type="date"
            value={form.dueDate}
          />
        </>
      )}
    </>
  );
}
