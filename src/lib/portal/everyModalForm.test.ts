import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { modalFieldProblems } from "./formValidation";

/**
 * What each form of the Staff Workspace asks for before it is sent: with nothing filled in, and with
 * numbers below zero and dates the wrong way round, by field. A new form, or a rule that is gone, shows here.
 */
const NEEDS = {
  addJobCardCollaborator: ["jobCardId, staffId", ""],
  addProposalCollaborator: ["proposalId, staffId", ""],
  approvalDecide: ["", ""],
  assignContracting: ["queryId, staffId", ""],
  assignContractingOwner: ["jobCardId, staffId", ""],
  assignJobCardCreator: ["queryId, staffId", ""],
  assignOperationsOwner: ["jobCardId, staffId", ""],
  assignQueryTeams: ["queryId", "ticketingScope"],
  assignQueryTicketing: ["queryId, ticketingStaffId", ""],
  assignTicketingOwner: ["jobCardId, staffId", ""],
  expense: ["cardAmount, category, expenseDate, paidBy", "cardAmount, cashAmount, epayAmount"],
  expenseReject: ["decisionNote", ""],
  invoice: ["invoiceNumber", "expectedAmount, receivedAmount"],
  jobCard: ["confirmedPax, queryId", "confirmedPax, roomCount, travelEndDate"],
  leave_create: ["endDate, reason, startDate", "endDate"],
  pnr: ["pnrCode, totalSeats", "totalSeats"],
  proposal: ["queryIds", "airfarePerPax, landCostPerPax, sellingPrice, taxRate, visaCostPerPax"],
  proposalHandoff: ["", ""],
  query: ["clientName, paxCount", "budgetAmount, paxCount, travelEndDate"],
  queryStatus: ["", ""],
  removeJobCardCollaborator: ["jobCardId, staffId", ""],
  removeProposalCollaborator: ["proposalId, staffId", ""],
  salesDecision: ["", ""],
  seat: ["seatNumber", ""],
  staff: ["staffEmail, staffName", ""],
  travelBatch: ["confirmedPax, jobCardId", "confirmedPax, roomCount, travelEndDate"],
  traveller: ["fullName", "email"],
};

const source = readFileSync(new URL("./formValidation.js", import.meta.url), "utf8");
const forms = [
  ...source.slice(source.indexOf("const MODAL_VALIDATORS = {")).matchAll(/^ {2}(\w+): validate/gm),
].map(([, name]) => name);
const DAY = /(?:Date|Due)$/;
const LAST_DAY = /(?:end|return|out)/i;

/** The rules of an expense are shared with the server, in a file of their own, with a field as a key. */
const shared = readFileSync(new URL("../../../convex/lib/expenseForm.ts", import.meta.url), "utf8");

/** Every field the rules speak of, filled in wrongly. */
const wrong = Object.fromEntries(
  [...source.matchAll(/form\.(\w+)|"(\w+)"/g), ...shared.matchAll(/^ {2}(\w+): "/gm)]
    .map(([, read, named]) => read ?? named)
    // What a saved claim opened with: then only what was changed since is checked.
    .filter((field) => field !== "_opened")
    .map((field) => {
      const day = LAST_DAY.test(field) ? "2026-01-01" : "2026-01-02";
      return [field, DAY.test(field) ? day : "-1"];
    })
);

test("every form asks for what it needs before it is sent", () => {
  const needs = Object.fromEntries(
    forms.map((form) => {
      const named = (values: typeof wrong) =>
        Object.keys(modalFieldProblems(form, values)).sort().join(", ");
      return [form, [named({}), named(wrong)]];
    })
  );
  expect(needs).toEqual(NEEDS);
});
