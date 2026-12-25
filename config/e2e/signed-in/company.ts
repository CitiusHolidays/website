import { createHash, randomUUID } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../../convex/_generated/api";
import { type E2eRoleProfileKey, e2eStaffEmail } from "../../../e2e/fixtures/staffProfiles";
import { isoDate } from "../../../e2e/helpers/date";

interface CompanyOptions {
  adminKey: string;
  appUrl: string;
  password: string;
  siteUrl: string;
  staffIds: ReadonlyMap<string, string>;
  url: string;
}

const CLIENT = "Journey Textiles";
const TRAVELLER = "Journey Traveller";
const PRICES = {
  airfarePerPax: 500,
  landCostPerPax: 1000,
  sellingPrice: 2500,
  visaCostPerPax: 100,
} as const;

/** One staff member's own connection, signed in like a person: password, session, access token. */
async function signedInClient(options: CompanyOptions, role: E2eRoleProfileKey) {
  const headers = { "content-type": "application/json", origin: options.appUrl };
  const session = await fetch(`${options.siteUrl}/api/auth/sign-in/email`, {
    body: JSON.stringify({ email: e2eStaffEmail(role), password: options.password }),
    headers,
    method: "POST",
  });
  const cookie = session.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  const response = await fetch(`${options.siteUrl}/api/auth/convex/token`, {
    headers: { ...headers, cookie },
  });
  if (!response.ok) {
    throw new Error(`Signing ${role} in for the made-up data returned HTTP ${response.status}`);
  }
  // SAFETY: Better Auth's Convex plugin owns this endpoint, and an unusable token fails the next call.
  const { token } = (await response.json()) as { token: string };
  const client = new ConvexHttpClient(options.url, { logger: false });
  client.setAuth(token);
  // The portal makes this call on every load. The first one links the login to its staff record.
  await client.mutation(api.authSync.syncMyPortalAccess, {});
  return client;
}

async function submitWebsiteEnquiry({ adminKey, url }: CompanyOptions) {
  // The public form goes through a gateway secret this run does not have, so its last step runs here.
  const client = new ConvexHttpClient(url, { logger: false }) as ConvexHttpClient & {
    setAdminAuth: (key: string) => void;
  };
  client.setAdminAuth(adminKey);
  const submit = internal.crm.inboundQueryIntents.submitIntentInternal;
  // SAFETY: an admin key may call internal functions; only the client's type limits it to public ones.
  await client.mutation(submit as unknown as FunctionReference<"mutation">, {
    clientName: "Journey Website Enquiry",
    consent: true,
    contactEmail: "journey-enquiry@citius-e2e.test",
    destination: "Leh",
    source: "Website",
    submissionKeyHash: createHash("sha256").update(randomUUID()).digest("hex"),
  });
}

/**
 * Gives every main list a record, by the same mutations the forms call and as the people who would:
 * one confirmed order with its Job Card, and around it a traveller, bookings, money and leave.
 */
export async function fillCompany(options: CompanyOptions) {
  const staffId = (role: E2eRoleProfileKey) => {
    const id = options.staffIds.get(role);
    if (!id) {
      throw new Error(`The seed returned no staff record for ${role}`);
    }
    return id;
  };
  const signIn = (role: E2eRoleProfileKey) => signedInClient(options, role);
  const [admin, sales, contracting, accounts, operations, ticketing, finance] = await Promise.all([
    signIn("admin"),
    signIn("sales"),
    signIn("contracting"),
    signIn("accounts"),
    signIn("operations"),
    signIn("ticketing"),
    signIn("finance"),
  ]);

  const dates = { travelEndDate: isoDate(50), travelStartDate: isoDate(45) };
  const query = await sales.mutation(api.crm.queries.create, {
    clientName: CLIENT,
    contractingStaffId: staffId("contracting"),
    destination: "Baku",
    paxCount: 2,
    queryType: "MICE",
    ticketingScope: "International",
    travelType: "International Travel",
    ...dates,
  });
  await admin.mutation(api.crm.queries.assignQueryTicketing, {
    queryId: query.id,
    staffId: staffId("ticketing"),
  });
  const proposal = await contracting.mutation(api.crm.proposals.create, {
    queryIds: [query.id],
    ...PRICES,
  });
  const proposalRevision = 1;
  await contracting.mutation(api.crm.proposals.sendToSales, {
    commandId: randomUUID(),
    proposalId: proposal.id,
    proposalRevision,
    queryId: query.id,
  });
  await sales.mutation(api.crm.queries.applySalesDecision, {
    commandId: randomUUID(),
    confirmedPax: 2,
    destination: "Baku",
    proposalId: proposal.id,
    proposalRevision,
    queryId: query.id,
    salesStatus: "Order Confirmed",
    ...dates,
  });
  const { id: jobCardId } = await accounts.mutation(api.crm.jobCards.createFromQuery, {
    confirmedPax: 2,
    queryId: query.id,
  });
  await admin.mutation(api.crm.jobCards.assignOperationsOwner, {
    jobCardId,
    staffId: staffId("operations"),
  });
  const { id: travellerId } = await operations.mutation(api.crm.travellers.create, {
    foodPreference: "Veg",
    fullName: TRAVELLER,
    guestType: "Client",
    jobCardId,
    paymentType: "Company Paid",
    roomType: "Double",
    // Also opens the traveller's visa record.
    visaRequired: true,
  });

  const expense = async () => {
    // Others need a reporting manager to submit an expense, and the seed gives them none.
    const { id: expenseId } = await admin.mutation(api.crm.finance.createExpense, {
      cardAmount: 1200,
      category: "F&B",
      expenseDate: isoDate(),
      paidBy: "Journey Payer",
    });
    await admin.mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
  };
  await Promise.all([
    expense(),
    operations.mutation(api.crm.ops.createHotel, {
      city: "Baku",
      jobCardId,
      name: "Journey Hotel",
    }),
    ticketing.mutation(api.crm.ticketing.createPnr, {
      airline: "Journey Air",
      jobCardId,
      pnrCode: "JRNY01",
      route: "BOM-GYD",
      totalSeats: 2,
    }),
    ticketing.mutation(api.crm.ticketing.createTicket, {
      jobCardId,
      paymentType: "Company Paid",
      ticketNumber: "JOURNEY-TICKET",
      ticketStatus: "Pending Issue",
      travellerId,
    }),
    ticketing.mutation(api.crm.ticketing.saveSeatAllocation, {
      jobCardId,
      seatNumber: "12A",
      status: "Held",
    }),
    finance.mutation(api.crm.finance.createInvoice, {
      dueDate: isoDate(20),
      expectedAmount: 5000,
      invoiceNumber: "JOURNEY-INVOICE",
      jobCardId,
    }),
    admin.mutation(api.crm.ops.createTourManager, { jobCardId, name: "Journey Tour Manager" }),
    admin.mutation(api.crm.externalTourManagerProfiles.create, {
      destinations: ["Baku"],
      email: "journey-manager@citius-e2e.test",
      name: "Journey External Manager",
    }),
    admin.mutation(api.crm.destinationGuides.saveDraft, {
      content: { intro: "Made up for tests.", matches: ["baku"], sections: [], title: "Baku" },
      expectedRevision: 0,
    }),
    sales.mutation(api.crm.staffTravel.create, {
      destination: "Baku",
      endDate: isoDate(3),
      startDate: isoDate(1),
    }),
    sales.mutation(api.crm.leave.create, {
      endDate: isoDate(31),
      reason: "Journey leave",
      startDate: isoDate(30),
    }),
    submitWebsiteEnquiry(options),
  ]);
}
