"use client";

import { Textarea } from "@/components/portal/PortalModalForm";

export function EntityModalApprovalFields({ modal, form, updateForm }) {
  return (
    <>
      {modal === "approvalDecide" && (
        <Textarea
          formField="decisionNote"
          help="Explain what details are needed or why this is rejected."
          label="Decision Note"
          onChange={updateForm}
          required
          value={form.decisionNote}
        />
      )}
      {modal === "expenseReject" && (
        <Textarea
          formField="decisionNote"
          help="The person who claimed it reads this."
          label="Reason"
          onChange={updateForm}
          required
          value={form.decisionNote}
        />
      )}
    </>
  );
}
