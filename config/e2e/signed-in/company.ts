import { createHash, randomUUID } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReference, FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import {
  type E2eRoleProfileKey,
  e2eStaffEmail,
  loadE2eStaffProfiles,
} from "../../../e2e/fixtures/staffProfiles";
import { isoDate } from "../../../e2e/helpers/date";
import type { JsonObject } from "../../../src/lib/jsonValue";
import { TARGET_ID } from "./environment";

/** One staff member's own connection to the backend. */
export interface CompanyClient {
  action: <Action extends FunctionReference<"action">>(
    action: Action,
    args: FunctionArgs<Action>
  ) => Promise<FunctionReturnType<Action>>;
  mutation: <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    args: FunctionArgs<Mutation>
  ) => Promise<FunctionReturnType<Mutation>>;
}

/** A backend to fill: the throwaway one of a signed-in run, or the one a flow holds in memory. */
export interface CompanyOffice {
  paymentSecret: string;
  revision: string;
  /** Runs a function that no person may call, as the backend itself. */
  runInternal: (path: string, args: JsonObject) => Promise<void>;
  signIn: (role: E2eRoleProfileKey) => Promise<CompanyClient>;
  staffIds: ReadonlyMap<string, string>;
  /** Sends a file to an upload address the backend gave out, and returns the stored file's id. */
  upload: (address: string, file: Blob) => Promise<string>;
}

interface BackendAddress {
  adminKey: string;
  appUrl: string;
  password: string;
  siteUrl: string;
  url: string;
}

const CLIENT = "Journey Textiles";
/** Its order is confirmed and still waits for a Job Card. */
const WAITING_CLIENT = "Journey Outfitters";
const TRAVELLER = "Journey Traveller";
/** A second record on the lists, so that a row which opens another row's record has one to open. */
const COMPANION = "Journey Companion";
/** Made up: a PDF of one empty page, never a real passport. */
const EMPTY_PAGE =
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n";
const PRICES = {
  airfarePerPax: 500,
  landCostPerPax: 1000,
  sellingPrice: 2500,
  visaCostPerPax: 100,
} as const;

/** One staff member's own connection, signed in like a person: password, session, access token. */
async function signedInClient(options: BackendAddress, role: E2eRoleProfileKey) {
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

async function runInternal({ adminKey, url }: BackendAddress, path: string, args: JsonObject) {
  const response = await fetch(`${url}/api/mutation`, {
    body: JSON.stringify({ args, format: "json", path }),
    headers: { authorization: `Convex ${adminKey}`, "content-type": "application/json" },
    method: "POST",
  });
  const result = await response.text();
  if (!(response.ok && result.includes('"status":"success"'))) {
    throw new Error(`${path} was refused for the made-up data: ${result}`);
  }
}

async function upload(address: string, file: Blob) {
  const response = await fetch(address, {
    body: file,
    headers: { "content-type": file.type },
    method: "POST",
  });
  // SAFETY: Convex storage answers an upload with the new file's id, and a wrong one is refused next.
  const { storageId } = (await response.json()) as { storageId: string };
  return storageId;
}

/** The throwaway backend of a signed-in run, reached as a browser and as its owner reach it. */
export function officeOnBackend(
  options: BackendAddress & Pick<CompanyOffice, "paymentSecret" | "revision" | "staffIds">
): CompanyOffice {
  const { paymentSecret, revision, staffIds } = options;
  return {
    paymentSecret,
    revision,
    runInternal: (path, args) => runInternal(options, path, args),
    signIn: (role) => signedInClient(options, role),
    staffIds,
    upload,
  };
}

/** The public form goes through a gateway secret this run does not have, so its last step runs here. */
const submitWebsiteEnquiry = (options: CompanyOffice, clientName: string) =>
  options.runInternal("crm/inboundQueryIntents:submitIntentInternal", {
    clientName,
    consent: true,
    contactEmail: "journey-enquiry@citius-e2e.test",
    destination: "Leh",
    source: "Website",
    submissionKeyHash: createHash("sha256").update(randomUUID()).digest("hex"),
  });

/**
 * Payment links are off until an Admin turns them on, and no seeded profile is an Admin, so the
 * Directors' profile is one for as long as that takes.
 */
async function turnOnPaymentLinks(options: CompanyOffice, admin: CompanyClient) {
  const profile = loadE2eStaffProfiles().find((candidate) => candidate.key === "admin");
  if (!profile) {
    throw new Error("The seeded profiles have no admin");
  }
  const { email, key, name, roles } = profile;
  const setRoles = (next: string[]) =>
    options.runInternal("crm/e2eSeed:upsertStaffProfile", {
      email,
      emailNormalized: email,
      key,
      name,
      roles: next,
    });
  const target = {
    expectedTargetDeployment: TARGET_ID,
    expectedTargetEnvironment: "development",
    expectedTargetRevision: options.revision,
    reason: "Made-up company",
  };
  await options.runInternal("crm/settings:activateOperationalControlPlane", {
    commandId: randomUUID(),
    expectedRevision: 0,
    ...target,
  });
  await setRoles([...roles, "Admin"]);
  await admin.mutation(api.crm.settings.applyOperationalChangeSet, {
    changes: [{ expectedRevision: 1, key: "payments.cashfree_payment_links", state: "enabled" }],
    commandId: randomUUID(),
    // It stays on: nothing turns it back later.
    restorationAfterMs: null,
    ...target,
  });
  await setRoles(roles);
}

/** An open payment link, as the server records one that the provider made. Nothing is sent. */
async function askForPayment(
  { paymentSecret: serverSecret }: CompanyOffice,
  finance: CompanyClient,
  invoiceId: string
) {
  const { id } = await finance.mutation(api.crm.paymentLinks.prepare, {
    amountMinor: 100_000,
    clientRequestId: randomUUID(),
    customerName: "Journey Payer",
    customerPhone: "+919800000000",
    expiresInDays: 7,
    invoiceId,
    purpose: "Journey advance",
    sendEmail: false,
    sendSms: false,
    serverSecret,
  });
  await finance.mutation(api.crm.paymentLinks.recordCreated, {
    id,
    serverSecret,
    url: "https://payments.example.test/journey",
  });
}

/** A passport on file with details nobody has compared with it yet. */
async function sendInPassport(
  { upload: send }: CompanyOffice,
  operations: CompanyClient,
  travellerId: string
) {
  const uploadUrl = await operations.action(api.crm.passportActions.generateUploadUrl, {
    travellerId,
  });
  const scan = new Blob([EMPTY_PAGE], { type: "application/pdf" });
  const storageId = await send(uploadUrl, scan);
  await operations.action(api.crm.passportActions.encryptAndStorePassport, {
    expiryDate: isoDate(2000),
    fileName: "journey-passport.pdf",
    mimeType: scan.type,
    nationality: "Indian",
    number: "Z0000000",
    // SAFETY: the backend's storage returned this id for the file just sent.
    tempStorageId: storageId as Id<"_storage">,
    travellerId,
  });
}

/**
 * Gives every main list a record, by the same mutations the forms call and as the people who would:
 * one confirmed order with its Job Card, and around it a traveller, bookings, money and leave.
 */
export async function fillCompany(options: CompanyOffice) {
  const staffId = (role: E2eRoleProfileKey) => {
    const id = options.staffIds.get(role);
    if (!id) {
      throw new Error(`The seed returned no staff record for ${role}`);
    }
    return id;
  };
  const { signIn } = options;
  // First and alone: the first token makes the signing key, and two at once would each make one.
  const admin = await signIn("admin");
  const [sales, contracting, accounts, operations, ticketing, finance] = await Promise.all([
    signIn("sales"),
    signIn("contracting"),
    signIn("accounts"),
    signIn("operations"),
    signIn("ticketing"),
    signIn("finance"),
  ]);

  const dates = { travelEndDate: isoDate(50), travelStartDate: isoDate(45) };
  const confirmOrder = async (clientName: string) => {
    const query = await sales.mutation(api.crm.queries.create, {
      clientName,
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
    return query.id;
  };
  const queryId = await confirmOrder(CLIENT);
  await confirmOrder(WAITING_CLIENT);
  const { id: jobCardId } = await accounts.mutation(api.crm.jobCards.createFromQuery, {
    confirmedPax: 2,
    queryId,
  });
  await admin.mutation(api.crm.jobCards.assignOperationsOwner, {
    jobCardId,
    staffId: staffId("operations"),
  });
  const addTraveller = (fullName: string) =>
    operations.mutation(api.crm.travellers.create, {
      foodPreference: "Veg",
      fullName,
      guestType: "Client",
      jobCardId,
      paymentType: "Company Paid",
      roomType: "Double",
      // Also opens the traveller's visa record.
      visaRequired: true,
    });
  const { id: companionId } = await addTraveller(COMPANION);
  const { id: travellerId } = await addTraveller(TRAVELLER);

  // One after another: each of these also updates the Job Card, and at once they would collide.
  await operations.mutation(api.crm.ops.createHotel, {
    city: "Baku",
    jobCardId,
    name: "Journey Hotel",
  });
  await operations.mutation(api.crm.ops.createHotel, {
    city: "Sheki",
    jobCardId,
    name: "Journey Lodge",
  });
  await ticketing.mutation(api.crm.ticketing.createPnr, {
    airline: "Journey Air",
    jobCardId,
    pnrCode: "JRNY01",
    route: "BOM-GYD",
    totalSeats: 2,
  });
  await ticketing.mutation(api.crm.ticketing.createPnr, {
    airline: "Journey Air",
    jobCardId,
    pnrCode: "JRNY02",
    route: "GYD-BOM",
    totalSeats: 2,
  });
  await ticketing.mutation(api.crm.ticketing.createTicket, {
    jobCardId,
    paymentType: "Company Paid",
    ticketNumber: "JOURNEY-RETURN",
    ticketStatus: "Pending Issue",
    travellerId: companionId,
  });
  await ticketing.mutation(api.crm.ticketing.createTicket, {
    jobCardId,
    paymentType: "Company Paid",
    ticketNumber: "JOURNEY-TICKET",
    ticketStatus: "Pending Issue",
    travellerId,
  });
  await ticketing.mutation(api.crm.ticketing.saveSeatAllocation, {
    jobCardId,
    seatNumber: "12A",
    status: "Held",
  });
  await ticketing.mutation(api.crm.ticketing.saveSeatAllocation, {
    jobCardId,
    seatNumber: "12B",
    status: "Held",
  });
  await finance.mutation(api.crm.finance.createInvoice, {
    dueDate: isoDate(25),
    expectedAmount: 700,
    invoiceNumber: "JOURNEY-BALANCE",
    jobCardId,
  });
  const { id: invoiceId } = await finance.mutation(api.crm.finance.createInvoice, {
    dueDate: isoDate(20),
    expectedAmount: 5000,
    invoiceNumber: "JOURNEY-INVOICE",
    jobCardId,
  });
  await turnOnPaymentLinks(options, admin);
  await askForPayment(options, finance, invoiceId);
  await sendInPassport(options, operations, travellerId);
  await admin.mutation(api.crm.ops.createTourManager, {
    jobCardId,
    name: "Journey Tour Manager",
  });
  await admin.mutation(api.crm.ops.createTourManager, {
    jobCardId,
    name: "Journey Relief Manager",
  });

  await admin.mutation(api.crm.externalTourManagerProfiles.create, {
    destinations: ["Baku"],
    email: "journey-manager@citius-e2e.test",
    name: "Journey External Manager",
  });
  await admin.mutation(api.crm.externalTourManagerProfiles.create, {
    destinations: ["Leh"],
    email: "journey-relief@citius-e2e.test",
    name: "Journey External Relief",
  });
  await admin.mutation(api.crm.destinationGuides.saveDraft, {
    content: { intro: "Made up for tests.", matches: ["baku"], sections: [], title: "Baku" },
    expectedRevision: 0,
  });
  await sales.mutation(api.crm.staffTravel.create, {
    destination: "Baku",
    endDate: isoDate(3),
    startDate: isoDate(1),
  });
  await contracting.mutation(api.crm.staffTravel.create, {
    destination: "Leh",
    endDate: isoDate(4),
    startDate: isoDate(2),
  });
  await sales.mutation(api.crm.leave.create, {
    endDate: isoDate(31),
    reason: "Journey leave",
    startDate: isoDate(30),
  });
  const officeId = await admin.mutation(api.crm.officeCheckInAdmin.createOffice, {
    city: "Pune",
    code: "JOURNEY",
    name: "Journey Office",
  });
  await admin.mutation(api.crm.officeCheckInAdmin.assignStaffOffice, {
    officeId,
    reason: "Made-up company",
    // SAFETY: the seed returned this id for its own staff record.
    staffId: staffId("sales") as Id<"staffUsers">,
  });
  // A Director submits without a reporting manager, so these go straight to Finance.
  const addExpense = (category: string, cardAmount: number, tripId?: string) =>
    admin.mutation(api.crm.finance.createExpense, {
      cardAmount,
      category,
      expenseDate: isoDate(),
      jobCardId: tripId,
      paidBy: "Journey Payer",
    });
  await addExpense("Visa", 300);
  // Four office requests, one for each place that approves one: a row and a record, here and in
  // Expenses. Then one of the trip: Accounts decides for its Job Cards and sees no office claim.
  for (const [cardAmount, tripId] of [[1200], [1300], [1400], [1500], [1600, jobCardId]] as const) {
    // biome-ignore lint/performance/noAwaitInLoops: the request codes follow this order
    const { id: expenseId } = await addExpense("F&B", cardAmount, tripId);
    await admin.mutation(api.crm.finance.submitExpenseForApproval, { expenseId });
  }
  await submitWebsiteEnquiry(options, "Journey Second Enquiry");
  await submitWebsiteEnquiry(options, "Journey Website Enquiry");
}
