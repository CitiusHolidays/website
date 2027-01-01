"use client";

import { ApprovalRecord } from "./approval/ApprovalRecord";
import { approvalListOrder } from "./approval/approvalRecordModel";
import { ExpenseRecord } from "./expense/ExpenseRecord";
import { expenseListOrder } from "./expense/expenseRecordModel";
import { InvoiceRecord } from "./invoice/InvoiceRecord";
import { invoiceListOrder } from "./invoice/invoiceRecordModel";
import { LeaveRecord } from "./leave/LeaveRecord";
import { leaveListOrder } from "./leave/leaveRecordModel";
import { PnrRecord } from "./pnr/PnrRecord";
import { pnrListOrder } from "./pnr/pnrRecordModel";
import { ProposalRecord } from "./proposal/ProposalRecord";
import { proposalListOrder } from "./proposal/proposalRecordModel";
import { QueryRecord } from "./query/QueryRecord";
import { queryListOrder } from "./query/queryRecordModel";
import type { SharedRecordKind } from "./recordNames";
import type { RecordDefinition } from "./recordTypes";
import { SeatRecord } from "./seat/SeatRecord";
import { seatListOrder } from "./seat/seatRecordModel";
import { TicketRecord } from "./ticket/TicketRecord";
import { ticketListOrder } from "./ticket/ticketRecordModel";

/** One entry per kind in `RECORD_NAMES`. Loads after the page: only `RecordDrawerProvider` asks for it. */
export const RECORD_DEFINITIONS = {
  approval: { Document: ApprovalRecord, listOrder: approvalListOrder },
  expense: { Document: ExpenseRecord, listOrder: expenseListOrder },
  invoice: { Document: InvoiceRecord, listOrder: invoiceListOrder },
  leave: { Document: LeaveRecord, listOrder: leaveListOrder },
  pnr: { Document: PnrRecord, listOrder: pnrListOrder },
  proposal: { Document: ProposalRecord, listOrder: proposalListOrder },
  query: { Document: QueryRecord, listOrder: queryListOrder },
  seat: { Document: SeatRecord, listOrder: seatListOrder },
  ticket: { Document: TicketRecord, listOrder: ticketListOrder },
} satisfies Record<SharedRecordKind, RecordDefinition>;
