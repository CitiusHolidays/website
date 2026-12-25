"use client";

import { ApprovalRecord } from "./approval/ApprovalRecord";
import { approvalListOrder } from "./approval/approvalRecordModel";
import { ExpenseRecord } from "./expense/ExpenseRecord";
import { expenseListOrder } from "./expense/expenseRecordModel";
import { HotelRecord } from "./hotel/HotelRecord";
import { hotelListOrder } from "./hotel/hotelRecordModel";
import { InvoiceRecord } from "./invoice/InvoiceRecord";
import { invoiceListOrder } from "./invoice/invoiceRecordModel";
import { LeaveRecord } from "./leave/LeaveRecord";
import { leaveListOrder } from "./leave/leaveRecordModel";
import { PassportRecord } from "./passport/PassportRecord";
import { passportListOrder } from "./passport/passportRecordModel";
import { PnrRecord } from "./pnr/PnrRecord";
import { pnrListOrder } from "./pnr/pnrRecordModel";
import { ProposalRecord } from "./proposal/ProposalRecord";
import { proposalListOrder } from "./proposal/proposalRecordModel";
import { QueryRecord } from "./query/QueryRecord";
import { queryListOrder } from "./query/queryRecordModel";
import type { SharedRecordKind } from "./recordNames";
import type { RecordDefinition } from "./recordTypes";
import { RoomingRecord } from "./rooming/RoomingRecord";
import { roomingListOrder } from "./rooming/roomingRecordModel";
import { SeatRecord } from "./seat/SeatRecord";
import { seatListOrder } from "./seat/seatRecordModel";
import { TicketRecord } from "./ticket/TicketRecord";
import { ticketListOrder } from "./ticket/ticketRecordModel";
import { TourManagerRecord } from "./tourManager/TourManagerRecord";
import { tourManagerListOrder } from "./tourManager/tourManagerRecordModel";
import { TravellerRecord } from "./traveller/TravellerRecord";
import { travellerListOrder } from "./traveller/travellerRecordModel";
import { VisaRecord } from "./visa/VisaRecord";
import { visaListOrder } from "./visa/visaRecordModel";

/** One entry per kind in `RECORD_NAMES`. Loads after the page: only `RecordDrawerProvider` asks for it. */
export const RECORD_DEFINITIONS = {
  approval: { Document: ApprovalRecord, listOrder: approvalListOrder },
  expense: { Document: ExpenseRecord, listOrder: expenseListOrder },
  hotel: { Document: HotelRecord, listOrder: hotelListOrder },
  invoice: { Document: InvoiceRecord, listOrder: invoiceListOrder },
  leave: { Document: LeaveRecord, listOrder: leaveListOrder },
  passport: { Document: PassportRecord, listOrder: passportListOrder },
  pnr: { Document: PnrRecord, listOrder: pnrListOrder },
  proposal: { Document: ProposalRecord, listOrder: proposalListOrder },
  query: { Document: QueryRecord, listOrder: queryListOrder },
  rooming: { Document: RoomingRecord, listOrder: roomingListOrder },
  seat: { Document: SeatRecord, listOrder: seatListOrder },
  ticket: { Document: TicketRecord, listOrder: ticketListOrder },
  tourManager: { Document: TourManagerRecord, listOrder: tourManagerListOrder },
  traveller: { Document: TravellerRecord, listOrder: travellerListOrder },
  visa: { Document: VisaRecord, listOrder: visaListOrder },
} satisfies Record<SharedRecordKind, RecordDefinition>;
