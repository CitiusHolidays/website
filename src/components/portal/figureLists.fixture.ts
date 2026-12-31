import type { Doc, Id, TableNames } from "@convex/_generated/dataModel";
import type { MutationCtx } from "@convex/_generated/server";
import { CONTRACTING_PIPELINE_COLUMNS } from "@convex/crm/contractingPipelinePolicy";
import type { MetricSourceType } from "@convex/crm/metricTypes";

/** The day the made-up reader looks at the page. */
export const TODAY = "2026-12-21";
const DAY = 86_400_000;

const SALES_STATUSES = [
  "Proposal in discussion",
  "Change in destination",
  "Date/Destination Change Required",
  "Order Confirmed",
  "Order Lost",
] as const;
/** Fewer queries in all than a home reads when it counts rows, so no number is cut short. */
const QUERY_TYPES = ["MICE", "Cement", "Cement Bidding"] as const;
const JOB_STATUSES = ["Open", "In Operations", "Ready for Departure", "Closed"] as const;
/** Yesterday, today, the last day of the thirty, and the day after it. */
const TRAVEL_DAYS = ["2026-12-20", TODAY, "2027-01-20", "2027-01-21"] as const;
const TICKET_STATUSES = [
  "Pending Issue",
  "Issued",
  "Name Change Required",
  "Reissue Required",
  "Refund Pending",
  "Refunded",
  "Cancelled",
] as const;
const VISA_STATUSES = [
  "Not Required",
  "Not Started",
  "Checklist Shared",
  "Documents Pending",
  "Documents Verified",
  "Appointment Scheduled",
  "Submitted",
  "Awaiting",
  "Approved",
  "Rejected",
  "Re-applied",
] as const;

type NewRow<Table extends TableNames> = Omit<Doc<Table>, "_creationTime" | "_id">;

interface Owner {
  authUserId: string;
  id: Id<"staffUsers">;
  name: string;
}

/** Every other record was made before the period. Mid-morning, so the day is the same everywhere. */
function numbered<Item, Row extends object>(
  items: readonly Item[],
  build: (item: Item, code: string) => Row
) {
  return items.map((item, index) => {
    const createdAt = Date.parse("2026-12-15T06:30:00Z") - (index % 2) * 45 * DAY + index;
    return { ...build(item, String(index + 1).padStart(4, "0")), createdAt, updatedAt: createdAt };
  });
}

const each = <Left, Right>(left: readonly Left[], right: readonly Right[]) =>
  left.flatMap((one) => right.map((other) => [one, other] as const));

const ownedBy = (owner: Owner | null) => owner?.authUserId ?? "auth-someone";

function queryRows(owner: Owner): NewRow<"queries">[] {
  const outcomes = each(SALES_STATUSES, CONTRACTING_PIPELINE_COLUMNS);
  return numbered(
    each(each([owner, null], QUERY_TYPES), outcomes),
    ([[person, queryType], [salesStatus, contractingStatus]], code) => ({
      clientName: "Acme",
      // Some the person costs and does not only sell, and some only open to them for the tickets.
      contractingOwnerId: person && Number(code) % 2 === 0 ? person.id : undefined,
      contractingStatus,
      createdBy: ownedBy(person),
      // One in three has been handed over with a place and dates, so it can wait for nobody.
      destination: Number(code) % 3 === 0 ? "Bali" : "",
      paxCount: 2,
      queryCode: `Q-${code}`,
      queryType,
      salesOwnerId: person?.authUserId,
      salesStatus,
      submittedToContractingAt: Number(code) % 3 === 0 ? 2000 : undefined,
      ticketingOwnerId: !person && Number(code) % 7 === 0 ? owner.id : undefined,
      travelStartDate: "2027-02-01",
      travelType: "Domestic Travel" as const,
    })
  );
}

const LEAVES = [
  { endDate: "2026-12-20", startDate: "2026-12-18", status: "Approved" },
  { endDate: TODAY, startDate: "2026-12-18", status: "Approved" },
  { endDate: "2027-01-09", startDate: "2026-12-27", status: "Approved" },
  { endDate: "2026-12-29", startDate: "2026-12-28", status: "Approved" },
  { endDate: "2026-12-23", startDate: "2026-12-22", status: "Pending" },
  { endDate: "2026-12-23", startDate: "2026-12-22", status: "Rejected" },
  { endDate: "2027-02-02", startDate: "2027-02-01", status: "Pending" },
] as const;

/** One leave for each made-up colleague: over, touching either end of the week, later, undecided. */
function leaveRows(staffIds: Id<"staffUsers">[]): NewRow<"staffLeaveRecords">[] {
  return numbered(LEAVES, (leave, code) => ({
    ...leave,
    createdBy: "auth-someone",
    reason: "Family",
    staffId: staffIds[Number(code) - 1],
  }));
}

function jobCardRows(owner: Owner): NewRow<"jobCards">[] {
  return numbered(
    each(each([owner, null], ["MICE", "Cement"] as const), each(JOB_STATUSES, TRAVEL_DAYS)),
    ([[person, queryType], [status, travelStartDate]], code) => ({
      clientName: "Acme",
      confirmedPax: 2,
      createdBy: ownedBy(person),
      jobCode: `JC-${code}`,
      queryType,
      status,
      travelStartDate,
    })
  );
}

function proposalRows(owner: Owner): NewRow<"proposals">[] {
  return numbered(
    each([owner, null], ["Draft", "Sent", "Sent"] as const),
    ([person, status], code) => ({
      clientName: "Acme",
      createdBy: ownedBy(person),
      preparedBy: person?.name ?? "Someone",
      proposalCode: `P-${code}`,
      status,
    })
  );
}

function approvalRows(): NewRow<"approvalRequests">[] {
  return numbered(
    ["Pending", "Approved", "Rejected", "Pending", "Pending"] as const,
    (status, code) => ({
      entityId: "none",
      entityType: "proposal",
      requestCode: `APR-${code}`,
      requestedBy: "auth-someone",
      status,
      summary: "Needs a decision",
      type: "Finance",
    })
  );
}

/** No hotel is stored as an empty name, or not at all. */
function travellerRows(jobCardIds: Id<"jobCards">[]): NewRow<"travellers">[] {
  return numbered(
    each(jobCardIds, [
      { hotelAllocation: "Hotel One", passportStatus: "Received", travelHub: "Delhi" },
      { hotelAllocation: "Hotel One", visaStatus: "Approved" as const },
      { hotelAllocation: "", passportStatus: "Pending", travelHub: "" },
      { passportStatus: "received", travelHub: "Mumbai", visaStatus: "Not Required" as const },
      {},
    ]),
    ([jobCardId, differs]) => ({
      callingStatus: "Pending" as const,
      createdBy: "auth-someone",
      foodPreference: "Veg" as const,
      fullName: "Asha",
      guestType: "Client" as const,
      jobCardId,
      paymentType: "Company Paid" as const,
      roomType: "Twin" as const,
      ticketStatus: "Pending Issue" as const,
      visaRequired: true,
      visaStatus: "Not Started" as const,
      ...differs,
    })
  );
}

function ticketRows(jobCardIds: Id<"jobCards">[]): NewRow<"tickets">[] {
  const kinds = each(TICKET_STATUSES, ["FIT Ticket", "Group Ticket", undefined] as const);
  return numbered(each(jobCardIds, kinds), ([jobCardId, [ticketStatus, ticketType]]) => ({
    createdBy: "auth-someone",
    jobCardId,
    paymentType: "Company Paid" as const,
    ticketStatus,
    ticketType,
  }));
}

function visaRows(
  trips: { jobCardId: Id<"jobCards">; travellerId: Id<"travellers"> }[]
): NewRow<"visaRecords">[] {
  return numbered(
    each(each(trips, VISA_STATUSES), ["auth-one", "auth-two"]),
    ([[trip, status], updatedBy]) => ({
      ...trip,
      status,
      updatedBy,
    })
  );
}

function pnrRows(jobCardIds: Id<"jobCards">[]): NewRow<"pnrs">[] {
  return numbered(each(jobCardIds, ["AAA", "BBB", "CCC"]), ([jobCardId, pnrCode]) => ({
    airline: "AI",
    createdBy: "auth-someone",
    issuedSeats: 1,
    jobCardId,
    pnrCode,
    route: "DEL-DPS",
    totalSeats: 2,
  }));
}

/** An invoice from before the balance flag carries none. */
function invoiceRows(jobCardIds: Id<"jobCards">[]): NewRow<"invoices">[] {
  const balances = [
    { balanceAmount: 500, dueDate: "2026-12-20", hasOutstandingBalance: true },
    { balanceAmount: 200, dueDate: TODAY, hasOutstandingBalance: true },
    { balanceAmount: 300, dueDate: "2026-10-01", hasOutstandingBalance: undefined },
    { balanceAmount: 0, dueDate: "2026-10-01", hasOutstandingBalance: false },
    { balanceAmount: 0, hasOutstandingBalance: undefined },
  ];
  return numbered(each(jobCardIds, balances), ([jobCardId, balance], code) => ({
    ...balance,
    createdBy: "auth-someone",
    expectedAmount: 500,
    invoiceNumber: `INV-${code}`,
    jobCardId,
    receivedAmount: 500 - balance.balanceAmount,
    status: "Generated" as const,
  }));
}

/** Made-up records of every status, half of them `owner`'s, and the table each of them went to. */
export async function insertFigureRecords(ctx: MutationCtx, owner: Owner) {
  const added: { id: string; table: MetricSourceType }[] = [];
  const insert = async <Table extends MetricSourceType>(table: Table, rows: NewRow<Table>[]) => {
    // SAFETY: a row of the table without the two fields the database adds is what `insert` takes.
    const ids = await Promise.all(rows.map((row) => ctx.db.insert(table, row as never)));
    added.push(...ids.map((id) => ({ id: String(id), table })));
    return ids;
  };
  await insert("queries", queryRows(owner));
  await insert("proposals", proposalRows(owner));
  await insert("approvalRequests", approvalRows());
  const staffIds = await Promise.all(
    LEAVES.map((_, index) =>
      ctx.db.insert("staffUsers", {
        active: true,
        createdAt: 1000,
        email: `away${index}@example.invalid`,
        emailNormalized: `away${index}@example.invalid`,
        name: `Colleague ${index}`,
        roles: ["Operations"],
        updatedAt: 1000,
      })
    )
  );
  await Promise.all(leaveRows(staffIds).map((row) => ctx.db.insert("staffLeaveRecords", row)));
  const jobCardIds = await insert("jobCards", jobCardRows(owner));
  // One Job Card of each owner and query type is enough for what hangs on it.
  const trips = jobCardIds.filter((_, index) => index % (jobCardIds.length / 4) === 0);
  const travellerIds = await insert("travellers", travellerRows(trips));
  await insert("tickets", ticketRows(trips));
  await insert("pnrs", pnrRows(trips));
  await insert("invoices", invoiceRows(trips));
  await insert(
    "visaRecords",
    visaRows(
      trips.map((jobCardId, index) => ({
        jobCardId,
        travellerId: travellerIds[(index * travellerIds.length) / trips.length],
      }))
    )
  );
  // Somebody said the visa is there, or is not needed: a traveller without a record is never ready.
  const known = (await Promise.all(travellerIds.map((id) => ctx.db.get("travellers", id)))).filter(
    (row) => row !== null && row.visaStatus !== "Not Started"
  );
  await insert(
    "visaRecords",
    numbered(known, (row) => ({
      jobCardId: row?.jobCardId ?? trips[0],
      status: row?.visaStatus ?? ("Approved" as const),
      travellerId: row?._id ?? travellerIds[0],
      updatedBy: "auth-one",
    }))
  );
  return added;
}
