import { describe, expect, test } from "bun:test";
import {
  buildTravelBatchModalInitial,
  deleteQuestionTitle,
  formatTravelBatchOwnerSummary,
} from "./workspaceContract";

test("The question before Delete names the kind of record that goes", () => {
  for (const [idField, title] of [
    ["approvalId", "Delete this approval?"],
    ["expenseId", "Delete this expense?"],
    ["hotelId", "Delete this hotel?"],
    ["invoiceId", "Delete this invoice?"],
    ["jobCardId", "Delete this Job Card?"],
    ["leaveId", "Delete this leave?"],
    ["pnrId", "Delete this PNR?"],
    ["proposalId", "Delete this Proposal?"],
    ["queryId", "Delete this Query?"],
    ["seatAllocationId", "Delete this seat?"],
    ["staffId", "Delete this staff member?"],
    ["ticketId", "Delete this ticket?"],
    ["tourManagerId", "Delete this tour manager?"],
    ["travellerId", "Delete this traveller?"],
    ["visaRecordId", "Delete this visa record?"],
  ]) {
    expect(deleteQuestionTitle({ [idField]: "record-1" })).toBe(title);
  }
});

describe("WorkspaceContract travel batches", () => {
  test("BuildTravelBatchModalInitial maps batch identity and operational fields", () => {
    expect(
      buildTravelBatchModalInitial({
        batch: {
          batchReference: "JC-0001-NS / B01",
          confirmedPax: 10,
          contractingOwnerId: "staff_1",
          contractingOwnerName: "Contracting",
          destination: "Dubai",
          id: "batch_1",
          jobCardId: "job_1",
          operationsOwnerId: "staff_2",
          operationsOwnerName: "Operations",
          roomCount: 5,
          status: "Open",
          ticketingOwnerId: "staff_3",
          ticketingOwnerName: "Ticketing",
          tourManagerName: "TM",
          travelEndDate: "2026-08-08",
          travelStartDate: "2026-08-01",
        },
      })
    ).toMatchObject({
      batchReference: "JC-0001-NS / B01",
      confirmedPax: "10",
      contractingOwnerName: "Contracting",
      destination: "Dubai",
      entityId: "batch_1",
      roomCount: "5",
      tourManagerName: "TM",
    });
  });

  test("FormatTravelBatchOwnerSummary joins assigned SPOCs", () => {
    expect(
      formatTravelBatchOwnerSummary({
        contractingOwnerName: "A",
        operationsOwnerName: "B",
        ticketingOwnerName: "",
      })
    ).toBe("A · B");
    expect(formatTravelBatchOwnerSummary({})).toBe("Unassigned");
  });
});
