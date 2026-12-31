"use client";

import { EntityModalApprovalFields } from "./EntityModalApprovalFields";
import { EntityModalExpenseFields } from "./EntityModalExpenseFields";
import { EntityModalInvoiceFields } from "./EntityModalInvoiceFields";
import { EntityModalLeaveFields } from "./EntityModalLeaveFields";
import { EntityModalPnrFields } from "./EntityModalPnrFields";
import { EntityModalSeatFields } from "./EntityModalSeatFields";
import { EntityModalStaffFields } from "./EntityModalStaffFields";
import { EntityModalTicketFields } from "./EntityModalTicketFields";

export function EntityModalFieldsSecondary(props) {
  return (
    <>
      <EntityModalPnrFields {...props} />
      <EntityModalTicketFields {...props} />
      <EntityModalSeatFields {...props} />
      <EntityModalInvoiceFields {...props} />
      <EntityModalExpenseFields {...props} />
      <EntityModalStaffFields {...props} />
      <EntityModalLeaveFields {...props} />
      <EntityModalApprovalFields {...props} />
    </>
  );
}
