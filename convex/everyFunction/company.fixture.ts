/// <reference types="vite/client" />
import aggregateTest from "@convex-dev/aggregate/test";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { fromAny } from "@total-typescript/shoehorn";
import { makeFunctionReference } from "convex/server";
import { convexTest, type TestConvex } from "convex-test";
import { api, internal } from "../_generated/api";
import type { Id, TableNames } from "../_generated/dataModel";
import betterAuthSchema from "../betterAuth/schema";
import { ALL_ROLES, type StaffRole } from "../crm/lib/rolePolicy";
import schema from "../schema";
import { modules } from "../test.setup";
import { ENVIRONMENT, FLIGHTS, RELEASE, REPORT, SECRET } from "./calls.fixture";
import { commandId, NOW, stopTheWorld, TRIP } from "./moment.fixture";
import { fileOutsiders } from "./outsiders.fixture";

const betterAuthModules = import.meta.glob([
  "../betterAuth/**/*.ts",
  "!../betterAuth/**/*.test.ts",
]);

export type Company = Awaited<ReturnType<typeof openCompany>>;
type Backend = TestConvex<typeof schema>;

/** The staff screens pass ids as text; the tables want them as ids. */
const idOf = <Table extends TableNames>(id: string) => fromAny<Id<Table>, string>(id);

export const issued = (name: string) => `https://auth.citius.test|${name}`;
const emailOf = (name: string) => `${name.toLowerCase().replaceAll(" ", "-")}@citius.test`;

/** A signed-in person as the server sees them. */
export const identityOf = (name: string) => ({
  email: emailOf(name),
  emailVerified: true,
  issuer: "https://auth.citius.test",
  name,
  subject: name,
  tokenIdentifier: issued(name),
});

/** People beside one member of staff for each role. */
export const LEAVER = "Leaver";
export const CUSTOMER = "Customer";
export const STRANGER = "Stranger";
/** Booked the trip, so sees its invoices and pays them. A traveller on it does not. */
export const ORGANIZER = "Organizer";
export const OUTSIDE_MANAGER = "Outside Manager";
/** May change trips in the office, but guides only the second group of this one. */
export const SECOND_GUIDE = "Second Group Guide";

async function hireEveryone(t: Backend) {
  return await t.run(async (ctx) => {
    const staff: Record<string, Id<"staffUsers">> = {};
    const hire = async (name: string, roles: StaffRole[], active = true) => {
      staff[name] = await ctx.db.insert("staffUsers", {
        active,
        authUserId: issued(name),
        createdAt: NOW,
        email: emailOf(name),
        emailNormalized: emailOf(name),
        name,
        roles,
        updatedAt: NOW,
      });
    };
    for (const role of ALL_ROLES) {
      // biome-ignore lint/performance/noAwaitInLoops: the ids follow this order
      await hire(role, [role]);
    }
    await ctx.db.patch("staffUsers", staff.Sales, {
      reportingManagerName: "Sales Head",
      reportingManagerStaffId: staff["Sales Head"],
    });
    await hire(SECOND_GUIDE, ["Tour Manager", "Operations", "Ticketing", "Contracting"]);
    // Once in every team, so any list that forgets to leave them out shows it.
    await hire(LEAVER, [...ALL_ROLES], false);
    return staff;
  });
}

const MAX_ROUNDS = 60;
/** Everybody who travels on the trip that the company is about. */
const WHOLE_TRIP = 4;

/** Lets the totals, search texts and counts catch up, as they do within a minute on the live site. */
async function settle(t: Backend) {
  const { crm } = internal;
  await t.mutation(crm.metricAggregates.reconcileAll, {});
  await t.mutation(crm.listSearch.reconcileAll, {});
  await t.mutation(crm.queryCommercialProjection.reconcileAll, {});
  await t.mutation(crm.notificationUnreadProjectionMigration.startReconciliation, {});
  const seen = new Set<string>();
  const done = new Set<string>();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one job can schedule the next
    const waiting = await t.run(async ({ db }) =>
      (await db.system.query("_scheduled_functions").collect()).filter(
        ({ _id, scheduledTime }) => !seen.has(_id) && scheduledTime < NOW + 60_000
      )
    );
    if (waiting.length === 0) {
      return;
    }
    for (const { _id, args, name } of waiting) {
      seen.add(_id);
      const call = `${name}${JSON.stringify(args)}`;
      if (!done.has(call) || name.includes("processDirtyUnit")) {
        done.add(call);
        const reference = makeFunctionReference<"mutation">(name.replace(".js:", ":"));
        // An action would go outside, and says so by failing here.
        // biome-ignore lint/performance/noAwaitInLoops: in the order they were scheduled
        await t.mutation(reference, args[0]).catch(() => undefined);
      }
    }
  }
}

/**
 * One made-up company with a record in every main list, filed by the same functions the screens
 * call and as the people who would.
 */
export async function openCompany() {
  const goOn = stopTheWorld(ENVIRONMENT);
  const t = convexTest({ modules, schema });
  rateLimiterTest.register(t, "rateLimiter");
  aggregateTest.register(t, "sacredBharatLeaderboardRanks");
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  // Loaded now: inside a transaction the test loader may not set the timers it uses.
  // Some of their own test helpers do not load, and are not needed.
  await Promise.allSettled(
    [rateLimiterTest.modules, aggregateTest.modules].flatMap((loaders) =>
      Object.values(loaders).map((load) => load())
    )
  );
  const staff = await hireEveryone(t);
  const as = (name: string) => t.withIdentity(identityOf(name));
  const [sales, contracting, accounts, operations, ticketing, finance, admin] = [
    "Sales",
    "Contracting",
    "Accounts",
    "Operations",
    "Ticketing",
    "Finance",
    "Admin",
  ].map(as);

  await switchOnPaymentLinks();
  const orders = await confirmOrders();
  const jobCardId = (
    await accounts.mutation(api.crm.jobCards.createFromQuery, {
      confirmedPax: 2,
      queryId: orders.ordered.queryId,
    })
  ).id;
  await admin.mutation(api.crm.jobCards.assignOperationsOwner, {
    jobCardId,
    staffId: staff.Operations,
  });
  const { id: spareJobCardId } = await accounts.mutation(api.crm.jobCards.createFromQuery, {
    confirmedPax: 2,
    queryId: orders.spare.queryId,
  });
  const trip = await planTrip(jobCardId);
  const money = await billTrip(jobCardId);
  const office = await runOffice(jobCardId);
  const outside = await t.run((ctx) =>
    fileOutsiders(ctx, {
      account: { email: emailOf(CUSTOMER), id: issued(CUSTOMER) },
      admin: { account: issued("Admin"), id: staff.Admin },
      askedQueryId: idOf<"queries">(orders.asked.queryId),
      expenseId: idOf<"expenseEntries">(money.expenseId),
      invoiceId: idOf<"invoices">(money.invoiceId),
      jobCardId: idOf<"jobCards">(jobCardId),
      now: NOW,
      organizer: { email: emailOf(ORGANIZER), id: issued(ORGANIZER) },
      proposalId: idOf<"proposals">(orders.ordered.proposalId),
      queryId: idOf<"queries">(orders.ordered.queryId),
      tourManager: { account: issued("Tour Manager"), id: staff["Tour Manager"] },
      travelBatchId: idOf<"travelBatches">(trip.travelBatchId),
      travellerId: idOf<"travellers">(trip.travellerId),
    })
  );
  const app = await openApp(jobCardId);
  const written = await writeToTravellers(jobCardId, trip.travellerId);
  await settle(t);

  /** What travellers see in the app, and the desk behind it. */
  async function openApp(card: string) {
    await operations.mutation(api.crm.jobCards.setAppPilot, { enabled: true, jobCardId: card });
    await operations.mutation(api.crm.tripContacts.save, {
      jobCardId: card,
      name: "Baku desk",
      phone: "+994120000000",
      role: "Local help",
      shownToTravellers: true,
    });
    await operations.mutation(api.crm.travellerChecklists.saveDraft, {
      expectedRevision: 0,
      items: [
        { dueDate: "2026-12-01", id: "item-1", kind: "traveller", note: null, title: "Pack" },
      ],
      jobCardId: card,
    });
    await operations.mutation(api.crm.travellerChecklists.publish, {
      expectedRevision: 1,
      jobCardId: card,
      shown: true,
    });
    await operations.mutation(api.crm.dayPlans.saveDraft, {
      days: [
        {
          date: TRIP.travelStartDate,
          stops: [
            {
              endTime: null,
              id: "stop-1",
              mapPlace: null,
              meetingPoint: null,
              note: null,
              place: "Old City",
              time: "09:30",
            },
          ],
          title: "Arrival",
        },
      ],
      expectedRevision: 0,
      jobCardId: card,
      title: "Baku",
    });
    await admin.mutation(api.crm.destinationGuides.saveDraft, {
      content: { intro: "Windy city.", matches: ["baku"], sections: [], title: "Baku" },
      expectedRevision: 0,
    });
    const { id: externalProfileId } = await admin.mutation(
      api.crm.externalTourManagerProfiles.create,
      { destinations: ["Baku"], email: "outside@guides.test", name: OUTSIDE_MANAGER }
    );
    await admin.mutation(api.crm.externalTourManagerProfiles.setAppAccess, {
      enabled: true,
      profileId: externalProfileId,
    });
    // Their first sign-in links the login to the account.
    await t.run(async ({ db }) => {
      const staffRows = await db.query("staffUsers").collect();
      const login = staffRows.find((row) => row.externalTourManagerProfileId);
      if (login) {
        await db.patch("staffUsers", login._id, { authUserId: issued(OUTSIDE_MANAGER) });
      }
    });
    await admin.mutation(api.crm.ops.createTourManager, {
      externalProfileId,
      jobCardId: card,
      name: OUTSIDE_MANAGER,
      travelBatchId: trip.travelBatchId,
    });
    await ticketing.mutation(api.crm.imports.commitFlightImport, {
      groups: FLIGHTS,
      jobCardId: idOf<"jobCards">(card),
    });
    const onTour = as("Tour Manager");
    await onTour.mutation(api.crm.fieldSync.pushHeadcountStop, {
      clientStopId: commandId(62),
      day: TRIP.travelStartDate,
      jobCardId: card,
      label: "Airport",
      presentTravellerIds: [trip.travellerId],
      startedAt: NOW,
    });
    await onTour.mutation(api.crm.fieldSync.recordAnnouncement, {
      body: "Meet at the gate.",
      clientAnnouncementId: commandId(63),
      jobCardId: card,
      recipientTravellerIds: [trip.travellerId],
      seenByTravellerIds: [],
      sharedAt: NOW,
    });
    await operations.action(api.crm.passportActions.encryptAndStorePassport, {
      dateOfBirth: "1988-04-05",
      expiryDate: "2027-01-31",
      fileName: "passport.pdf",
      mimeType: "application/pdf",
      nationality: "Indian",
      number: "Z0000000",
      tempStorageId: await t.run((ctx) =>
        ctx.storage.store(new Blob(["passport"], { type: "application/pdf" }))
      ),
      travellerId: trip.companionId,
    });
    const customer = as(CUSTOMER);
    await customer.mutation(api.sacredBharat.upsertMyPassportProfile, {
      displayName: "Temple Traveller",
      isPublic: true,
      shareRecentVisits: true,
      shareWishlist: true,
      slug: "temple-traveller",
    });
    await customer.mutation(api.sacredBharat.markTempleVisited, { templeId: "somnath" });
    await customer.mutation(api.sacredBharat.createGroup, { name: "Family" });
    await as(STRANGER).mutation(api.sacredBharat.joinGroupByInviteCode, {
      inviteCode: await t.run(
        async ({ db }) => (await db.query("sacredBharatGroups").first())?.inviteCode ?? ""
      ),
    });
    await operations.mutation(api.crm.travelerFeedback.setAppFeedbackOpen, {
      jobCardId: card,
      open: true,
    });
    const enquire = (clientName: string, key: string) =>
      t.mutation(internal.crm.inboundQueryIntents.submitIntentInternal, {
        clientName,
        consent: true,
        contactEmail: "visitor@public.test",
        destination: "Leh",
        source: "Website",
        submissionKeyHash: key.repeat(64),
      });
    await enquire("Website Visitor", "b");
    const { id: reportId } = await as("Tour Manager").mutation(api.crm.postTourReports.saveDraft, {
      content: REPORT,
      expectedRevision: 0,
      jobCardId: idOf<"jobCards">(card),
    });
    return await t.run(async ({ db }) => ({
      changeSetId: (await db.query("operationalControlChangeSets").first())?._id,
      contactId: (await db.query("tripContacts").first())?._id,
      draftId: (await db.query("itineraries").first())?._id,
      externalProfileId,
      groupId: (await db.query("sacredBharatGroups").first())?._id,
      guideId: (await db.query("destinationGuides").first())?._id,
      intentId: (await db.query("inboundQueryIntents").first())?._id,
      inviteCode: (await db.query("sacredBharatGroups").first())?.inviteCode,
      itemId: "item-1",
      reportId,
      salesNoticeId: (await db.query("notifications").collect()).find(
        (notice) => notice.recipientStaffId === staff.Sales
      )?._id,
    }));
  }

  /** Payment links are off until an Admin turns them on. */
  async function switchOnPaymentLinks() {
    await t.mutation(internal.crm.settings.activateOperationalControlPlane, {
      ...RELEASE,
      commandId: commandId(60),
      expectedRevision: 0,
      reason: "Made-up company",
    });
    await admin.mutation(api.crm.settings.applyOperationalChangeSet, {
      ...RELEASE,
      changes: [
        { expectedRevision: 1, key: "payments.cashfree_payment_links", state: "enabled" },
        { expectedRevision: 1, key: "payments.customer_invoice_payments", state: "enabled" },
        { expectedRevision: 1, key: "messages.customer_phone", state: "enabled" },
        { expectedRevision: 1, key: "messages.trip_reminders", state: "enabled" },
        { expectedRevision: 1, key: "payments.payment_review", state: "enabled" },
        { expectedRevision: 1, key: "crm.customer_trip_access", state: "enabled" },
        { expectedRevision: 1, key: "email.crm_retry", state: "enabled" },
        { expectedRevision: 1, key: "inbound.crm_intake", state: "enabled" },
        { expectedRevision: 1, key: "inbound.sales_bell", state: "enabled" },
        { expectedRevision: 1, key: "inbound.sales_email", state: "enabled" },
        { expectedRevision: 1, key: "jobs.cleanup_passenger_exports", state: "enabled" },
      ],
      commandId: commandId(61),
      reason: "Made-up company",
      restorationAfterMs: null,
    });
  }

  /** One order for each point of its life: asked, priced, offered, and confirmed. */
  async function confirmOrders() {
    const ask = async (clientName: string) => {
      const query = await sales.mutation(api.crm.queries.create, {
        clientName,
        contractingStaffId: staff.Contracting,
        destination: "Baku",
        paxCount: 2,
        queryType: "MICE",
        ticketingScope: "International",
        travelType: "International Travel",
        ...TRIP,
      });
      await admin.mutation(api.crm.queries.assignQueryTicketing, {
        queryId: query.id,
        staffId: staff.Ticketing,
      });
      return query;
    };
    const price = (queryId: string) =>
      contracting.mutation(api.crm.proposals.create, {
        airfarePerPax: 500,
        itinerarySummary: "Four nights in Baku",
        landCostPerPax: 1000,
        queryIds: [queryId],
        sellingPrice: 2500,
        visaCostPerPax: 100,
      });
    const offer = async (number: number, queryId: string) => {
      const { id: proposalId } = await price(queryId);
      await contracting.mutation(api.crm.proposals.sendToSales, {
        commandId: commandId(number),
        proposalId,
        proposalRevision: 1,
        queryId,
      });
      return proposalId;
    };
    const asked = { queryId: (await ask("Asked Mills")).id };
    const priced = { proposalId: "", queryId: (await ask("Priced Paper")).id };
    priced.proposalId = (await price(priced.queryId)).id;
    const offered = { proposalId: "", queryId: (await ask("Offered Optics")).id };
    offered.proposalId = await offer(1, offered.queryId);
    const confirm = async (number: number, clientName: string) => {
      const { id: queryId } = await ask(clientName);
      const proposalId = await offer(number, queryId);
      await sales.mutation(api.crm.queries.applySalesDecision, {
        commandId: commandId(number + 1),
        confirmedPax: 2,
        destination: "Baku",
        proposalId,
        proposalRevision: 1,
        queryId,
        salesStatus: "Order Confirmed",
        ...TRIP,
      });
      return { proposalId, queryId };
    };
    await as("Sales Cement").mutation(api.crm.queries.create, {
      clientName: "Cement Works",
      contractingStaffId: staff["Contracting Cement"],
      destination: "Goa",
      paxCount: 40,
      queryType: "Cement",
      ticketingScope: "Domestic",
      travelType: "Domestic Travel",
      ...TRIP,
    });
    const waiting = await confirm(2, "Waiting Weavers");
    const ordered = await confirm(4, "Journey Textiles");
    const spare = await confirm(6, "Spare Spices");
    return { asked, offered, ordered, priced, spare, waiting };
  }

  async function planTrip(card: string) {
    const { id: travelBatchId } = await admin.mutation(api.crm.jobCards.createTravelBatch, {
      confirmedPax: 2,
      jobCardId: card,
      ...TRIP,
    });
    const addTraveller = async (
      fullName: string,
      extra: { guardianTravellerIds?: string[]; isMinor?: boolean; visaRequired?: boolean } = {}
    ) =>
      (
        await operations.mutation(api.crm.travellers.create, {
          contactNo: "+919800000001",
          email: `${fullName.split(" ")[0].toLowerCase()}@guests.test`,
          foodPreference: "Veg",
          fullName,
          guestType: "Client",
          isMinor: false,
          jobCardId: card,
          paymentType: "Company Paid",
          roomType: "Double",
          travelBatchId,
          visaRequired: true,
          ...extra,
        })
      ).id;
    const travellerId = await addTraveller("Asha Rao");
    const companionId = await addTraveller("Ravi Rao");
    const plainTravellerId = await addTraveller("Nila Rao");
    const childId = await addTraveller("Tara Rao", {
      guardianTravellerIds: [travellerId],
      isMinor: true,
    });
    const { id: hotelId } = await operations.mutation(api.crm.ops.createHotel, {
      checkInDate: TRIP.travelStartDate,
      checkOutDate: TRIP.travelEndDate,
      city: "Baku",
      jobCardId: card,
      name: "Journey Hotel",
    });
    const { id: pnrId } = await ticketing.mutation(api.crm.ticketing.createPnr, {
      airline: "Journey Air",
      jobCardId: card,
      pnrCode: "jrny01",
      route: "BOM-GYD",
      totalSeats: 4,
    });
    const { id: ticketId } = await ticketing.mutation(api.crm.ticketing.createTicket, {
      jobCardId: card,
      paymentType: "Company Paid",
      pnrId,
      ticketNumber: "T-1",
      ticketStatus: "Issued",
      travellerId,
    });
    const { id: seatAllocationId } = await ticketing.mutation(
      api.crm.ticketing.saveSeatAllocation,
      { jobCardId: card, pnrId, seatNumber: "12A", status: "Assigned", travellerId }
    );
    // The same seat number on another flight is another seat.
    const { id: returnPnrId } = await ticketing.mutation(api.crm.ticketing.createPnr, {
      airline: "Journey Air",
      jobCardId: card,
      pnrCode: "back01",
      route: "GYD-BOM",
      totalSeats: 4,
    });
    await ticketing.mutation(api.crm.ticketing.createTicket, {
      jobCardId: card,
      paymentType: "Company Paid",
      pnrId: returnPnrId,
      seatNumber: "12A",
      ticketNumber: "T-9",
      ticketStatus: "Issued",
      travellerId,
    });
    const { id: tourManagerId } = await admin.mutation(api.crm.ops.createTourManager, {
      jobCardId: card,
      name: "Tour Manager",
      staffId: staff["Tour Manager"],
    });
    const { id: secondBatchId } = await admin.mutation(api.crm.jobCards.createTravelBatch, {
      confirmedPax: 1,
      jobCardId: card,
      ...TRIP,
    });
    await admin.mutation(api.crm.ops.createTourManager, {
      jobCardId: card,
      name: SECOND_GUIDE,
      staffId: staff[SECOND_GUIDE],
      travelBatchId: secondBatchId,
    });
    // A guest from before every traveller got a visa record.
    await t.run(async ({ db }) => {
      const rows = await db.query("visaRecords").collect();
      const old = rows.find((row) => row.travellerId === plainTravellerId);
      if (old) {
        await db.delete("visaRecords", old._id);
      }
    });
    const visaRecordId = await t.run(
      async ({ db }) =>
        (await db.query("visaRecords").collect()).find((row) => row.travellerId === travellerId)
          ?._id
    );
    const taskId = await t.run(async ({ db }) => (await db.query("checklistTasks").first())?._id);
    return {
      childId,
      companionId,
      hotelId,
      plainTravellerId,
      pnrId,
      seatAllocationId,
      taskId,
      ticketId,
      tourManagerId,
      travelBatchId,
      travellerId,
      visaRecordId,
    };
  }

  async function billTrip(card: string) {
    const { id: invoiceId } = await finance.mutation(api.crm.finance.createInvoice, {
      dueDate: "2026-11-01",
      expectedAmount: 5000,
      invoiceNumber: "INV-1",
      jobCardId: card,
      receivedAmount: 1500,
    });
    const spend = async (person: typeof admin, category: string, cardAmount: number) =>
      (
        await person.mutation(api.crm.finance.createExpense, {
          cardAmount,
          category,
          expenseDate: "2026-11-10",
          paidBy: "Company card",
        })
      ).id;
    const expenseId = await spend(admin, "Visa", 300);
    // Paid in three ways, and each part differs from the others.
    const { id: splitExpenseId } = await admin.mutation(api.crm.finance.createExpense, {
      cardAmount: 100,
      cashAmount: 20,
      category: "Transport",
      epayAmount: 3,
      expenseDate: "2026-11-09",
      jobCardId: card,
      paidBy: "Company card",
    });
    // Counted as a cost of the trip, so that its profit is not its revenue.
    const { id: paidExpenseId } = await admin.mutation(api.crm.finance.createExpense, {
      cardAmount: 40,
      category: "Tips",
      expenseDate: "2026-11-08",
      jobCardId: card,
      paidBy: "Company card",
    });
    await admin.mutation(api.crm.finance.submitExpenseForApproval, { expenseId: paidExpenseId });
    await finance.mutation(api.crm.finance.decideExpenseFinance, {
      decisionNote: "Paid",
      expenseId: paidExpenseId,
      reimbursementStatus: "Pending",
      status: "Approved",
    });
    const sentExpenseId = await spend(sales, "F&B", 1200);
    await sales.mutation(api.crm.finance.submitExpenseForApproval, { expenseId: sentExpenseId });
    const approvedExpenseId = await spend(admin, "Hotel", 900);
    await admin.mutation(api.crm.finance.submitExpenseForApproval, {
      expenseId: approvedExpenseId,
    });
    const { id: plainInvoiceId } = await finance.mutation(api.crm.finance.createInvoice, {
      expectedAmount: 900,
      invoiceNumber: "INV-0",
      jobCardId: card,
    });
    return {
      approvedExpenseId,
      expenseId,
      invoiceId,
      plainInvoiceId,
      sentExpenseId,
      splitExpenseId,
    };
  }

  async function runOffice(card: string) {
    const { id: leaveId } = await sales.mutation(api.crm.leave.create, {
      endDate: "2026-11-26",
      reason: "Family",
      startDate: "2026-11-25",
    });
    const { id: travelId } = await sales.mutation(api.crm.staffTravel.create, {
      destination: "Baku",
      endDate: "2026-11-20",
      startDate: "2026-11-18",
    });
    const officeId = await admin.mutation(api.crm.officeCheckInAdmin.createOffice, {
      city: "Pune",
      code: "PUNE",
      name: "Pune",
    });
    for (const staffId of [staff.Sales, staff.Operations]) {
      // biome-ignore lint/performance/noAwaitInLoops: one person at a time, as on the screen
      await admin.mutation(api.crm.officeCheckInAdmin.assignStaffOffice, {
        officeId,
        reason: "Works here",
        staffId,
      });
    }
    const clockIn = (person: typeof admin) =>
      person.mutation(api.crm.officeCheckIns.clockInViaGateway, {
        gatewaySecret: SECRET,
        location: { kind: "not_requested" },
        observedIp: "198.51.100.7",
      });
    // Nobody is on the office network, so everyone is asked where they are.
    await admin.mutation(api.crm.officeCheckInAdmin.saveRule, {
      confirmEnforcement: false,
      enforcementMode: "report_only",
      expectedVersion: null,
      geofence: null,
      networks: [{ cidr: "203.0.113.0/24", kind: "office", label: "Pune" }],
      officeId,
      reason: "Made-up company",
      requirement: "network",
      timeZone: "Asia/Kolkata",
    });
    await clockIn(sales);
    await clockIn(operations);
    const { id: savedViewId } = await sales.mutation(api.crm.savedViews.create, {
      filterState: { status: "Open" },
      name: "Mine",
      pathname: "/portal/sales/queries",
      view: "queries",
    });
    return await t.run(async ({ db }) => {
      const mine = (await db.query("notifications").collect()).find(
        (notice) => notice.recipientStaffId === staff.Admin || notice.recipientRole === "Admin"
      );
      const approval = await db.query("approvalRequests").order("desc").first();
      const sessions = await db.query("officeCheckIns").collect();
      const sessionOf = (staffId: Id<"staffUsers">) =>
        sessions.find((row) => row.staffId === staffId)?._id;
      return {
        approvalId: approval?._id,
        awayCheckInId: sessionOf(staff.Operations),
        checkInId: sessionOf(staff.Sales),
        jobCardId: card,
        leaveId,
        notificationId: mine?._id ?? (await db.query("notifications").first())?._id,
        officeId,
        savedViewId,
        travelId,
      };
    });
  }

  /** Operations write to the whole trip and to one traveller. The tour manager wrote one before. */
  async function writeToTravellers(card: string, travellerId: string) {
    const send = async (words: string, command: number, chosen?: string[]) =>
      (
        await operations.mutation(api.crm.officeAnnouncements.send, {
          body: words,
          clientAnnouncementId: commandId(command),
          expectedRecipientCount: chosen?.length ?? WHOLE_TRIP,
          jobCardId: card,
          travellerIds: chosen,
        })
      ).id;
    const sentToAllId = await send("Bring a warm coat.", 64);
    const sentToOneId = await send("Your room has changed.", 65, [travellerId]);
    const rows = await t.run(async ({ db }) => await db.query("fieldAnnouncements").collect());
    return { guideWroteId: rows.find(({ source }) => !source)?._id, sentToAllId, sentToOneId };
  }

  return {
    as,
    goOn,
    ids: { ...money, ...office, ...trip, ...outside, ...app, ...written, spareJobCardId },
    orders,
    staff,
    t,
  };
}
