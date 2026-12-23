import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { NOW, outcome, type Who, type World, world } from "./groupWrites.fixture";
import { publishWorkNotification } from "./lib/notifications";
import { METRIC_VERSION } from "./metricAggregates";

// Synthetic data only. The home and the emails of a person with one group. In the fixture that is
// group A, with two travellers, two waiting tickets and one visa.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const DAY = 24 * 60 * 60 * 1000;
const OWN = { tickets: 2, travellers: 2, visas: 1 };
type Period = { from: string; to: string } | undefined;

const countsOf = async ({ actor }: World, dateRange?: Period) => {
  const { metrics, progress } = await actor.query(api.crm.dashboard.getPortalSummary, {
    dateRange,
    referenceDate: "2026-12-22",
    referenceNow: NOW,
  });
  return {
    tickets: metrics.ticketsPending,
    travellers: progress.rooming.total,
    visas: metrics.visaPending,
  };
};

/** Published totals of the department, far from what any one group has. */
const publishTotals = (w: World) =>
  w.t.run(async (ctx) => {
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
    const values = { "tickets.pending": 70, "travellers.total": 60, "visas.pending": 50 };
    await Promise.all(
      ["all", "cement", `job:${w.jobCardId}`].flatMap((scope) => [
        ctx.db.insert("crmMetricBuckets", {
          periodKey: "2026-12",
          periodType: "month",
          scope,
          updatedAt: NOW,
          values,
        }),
        ctx.db.insert("crmMetricBuckets", {
          periodKey: "2026-12-22",
          periodType: "day",
          scope,
          updatedAt: NOW,
          values,
        }),
      ])
    );
  });

const batchOf = (w: World, rows: World["mine"]) =>
  w.t.run((ctx) => {
    const id = ctx.db.normalizeId("travelBatches", rows.travelBatchId);
    if (!id) {
      throw new Error("no group");
    }
    return Promise.resolve(id);
  });
const setRoles = (w: World, roles: Doc<"staffUsers">["roles"]) =>
  w.t.run((ctx) => ctx.db.patch("staffUsers", w.staffId, { roles }));

describe("The home with published totals", () => {
  test.each(["tourManager", "oneGroup", "oneGroupHead"] as const)(
    "%s counts the own group, also after a traveller moved and with rows of nobody",
    async (who) => {
      const w = await world(who);
      await publishTotals(w);
      expect(await countsOf(w)).toEqual(OWN);
      const [own, other] = [await batchOf(w, w.mine), await batchOf(w, w.theirs)];
      const move = (id: Id<"travellers">, travelBatchId: Id<"travelBatches">) =>
        w.t.run((ctx) => ctx.db.patch("travellers", id, { travelBatchId }));
      // Traveller B has a ticket of their own, one on the shared PNR, and a visa.
      await move(w.theirs.travellerId, own);
      expect(await countsOf(w)).toEqual({ tickets: 4, travellers: 3, visas: 2 });
      await move(w.theirs.travellerId, other);
      await move(w.mine.travellerId, other);
      expect(await countsOf(w)).toEqual({ tickets: 0, travellers: 1, visas: 0 });
      // The rows of a traveller who is gone name nobody.
      await w.t.run((ctx) => ctx.db.delete("travellers", w.mine.travellerId));
      expect(await countsOf(w)).toEqual({ tickets: 0, travellers: 1, visas: 0 });
    }
  );

  test("one group on this trip, and the whole of another", async () => {
    const w = await world("tourManager");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      await ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "someone",
        jobCardId: w.otherJobCardId,
        name: "tourManager",
        staffId: w.staffId,
        status: "Assigned",
        updatedAt: NOW,
      });
      await ctx.db.patch("jobCards", w.otherJobCardId, {
        assignedTourManagerStaffIds: [w.staffId],
      });
    });
    // The other trip adds its two travellers, one ticket and one visa.
    expect(await countsOf(w)).toEqual({ tickets: 3, travellers: 4, visas: 2 });
  });

  test.each(["admin", "head"] as const)("%s keeps the department's totals", async (who) => {
    const w = await world(who);
    await publishTotals(w);
    expect(await countsOf(w)).toEqual({ tickets: 70, travellers: 60, visas: 50 });
  });

  // People with these roles can lead one group as well.
  const HEADS: [string, Doc<"staffUsers">["roles"]][] = [
    ["Sales Head", ["Sales Head", "Tour Manager"]],
    ["HR", ["HR", "Tour Manager"]],
  ];
  test.each(HEADS)("%s who leads one group counts that group, not 0", async (_name, roles) => {
    const w = await world("oneGroup");
    await setRoles(w, roles);
    await publishTotals(w);
    expect(await countsOf(w)).toEqual(OWN);
  });

  // The trip of the group is found by assignment, also when its Job Card is not among the newest.
  test("a Head with one group, in a period that starts after the trip was opened", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { createdAt: NOW - 60 * DAY }));
    expect((await countsOf(w, { from: "2026-12-22", to: "2026-12-22" })).tickets).not.toBe(70);
  });
  test("a Head with one group, whose trip is older than the newest 240", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      await Promise.all(
        Array.from({ length: 240 }, (_, index) =>
          ctx.db.insert("jobCards", {
            clientName: "Acme",
            confirmedPax: 2,
            createdAt: NOW + 1,
            createdBy: "someone",
            jobCode: `JC-NEW-${index}`,
            status: "Open",
            updatedAt: NOW,
          })
        )
      );
    });
    expect((await countsOf(w)).tickets).not.toBe(70);
  });
});

/** The last look before an email is sent, which also fills it in. */
const maySend = (w: World, jobId: Id<"notificationEmailOutbox">) =>
  outcome(w.t.query(internal.crm.notificationEmailDetails.getNotificationEmailDetails, { jobId }));
const CHANGED = "NOTIFICATION_EMAIL_RECIPIENT_ACCESS_CHANGED";

const emailsTo = (w: World) =>
  w.t.run(async (ctx) =>
    (await ctx.db.query("notificationEmailOutbox").collect()).filter(
      ({ recipientStaffId }) => recipientStaffId === w.staffId
    )
  );

describe("An email that waits", () => {
  /** Only `blocked` holds the departure up. The email about it is queued. */
  const queued = async (who: Who) => {
    const w = await world(who);
    await w.t.run(async (ctx) => {
      await ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2026-12-28" });
      for (const { _id } of await ctx.db.query("travellers").collect()) {
        await ctx.db.patch("travellers", _id, {
          visaStatus: _id === w.mine.travellerId ? "Not Started" : "Approved",
        });
      }
      await publishWorkNotification(ctx, "departure_14d_visa_not_ready", {
        body: "Look at this.",
        entityId: w.jobCardId,
        entityType: "jobCard",
        title: "Visa blockers before departure",
      });
    });
    const [email] = await emailsTo(w);
    return { email, w };
  };

  test.each([
    ["oneGroupHead", CHANGED],
    ["head", "saved"],
  ] as const)("about a departure, to %s, when who holds it up has moved: %s", async (who, sent) => {
    const { email, w } = await queued(who);
    const travelBatchId = await batchOf(w, w.theirs);
    await w.t.run((ctx) => ctx.db.patch("travellers", w.mine.travellerId, { travelBatchId }));
    expect(await maySend(w, email._id)).toBe(sent);
  });

  test.each([
    ["mine", "saved"],
    ["theirs", CHANGED],
  ] as const)("from before purposes were kept, about a ticket of %s: %s", async (whose, sent) => {
    const { email, w } = await queued("oneGroupHead");
    const { ticketId } = w[whose];
    await w.t.run(async (ctx) => {
      await ctx.db.patch("tickets", ticketId, { ticketStatus: "Reissue Required" });
      await ctx.db.patch("notificationEmailOutbox", email._id, {
        entityId: ticketId,
        entityType: "ticket",
        recipientPurposes: undefined,
        title: "Ticketing action needed",
      });
    });
    expect(await maySend(w, email._id)).toBe(sent);
  });
});

test("the office's work on another group's rows emails nobody of the own group", async () => {
  const w = await world("oneGroupHead");
  const office = w.t.withIdentity({
    email: "office@example.invalid",
    issuer: "https://group-writes.test",
    subject: "office",
    tokenIdentifier: "https://group-writes.test|office",
  });
  await w.t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: "https://group-writes.test|office",
      createdAt: NOW,
      legacyAuthUserId: "office",
      status: "linked",
      updatedAt: NOW,
    });
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "https://group-writes.test|office",
      createdAt: NOW,
      email: "office@example.invalid",
      emailNormalized: "office@example.invalid",
      name: "Office",
      roles: ["Admin", "Head of Ticketing"],
      updatedAt: NOW,
    });
  });
  const { seatAllocationId, ticketId, travellerId, visaRecordId } = w.theirs;
  await office.mutation(api.crm.ticketing.updateTicketStatus, {
    ticketId,
    ticketStatus: "Reissue Required",
  });
  await office.mutation(api.crm.ticketing.updateSeatAllocation, {
    seatAllocationId,
    status: "Assigned",
  });
  await office.mutation(api.crm.travellers.update, { specialRequests: "Aisle", travellerId });
  await office.mutation(api.crm.visa.updateRecord, { status: "Rejected", visaRecordId });
  await office.mutation(api.crm.visa.updateRecord, { status: "Approved", visaRecordId });
  expect(await emailsTo(w)).toEqual([]);
  // The one email that names a ticket is for work, which is where the group is checked.
  const all = await w.t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect());
  expect(all.map(({ entityType, recipientPurposes }) => [entityType, recipientPurposes])).toEqual([
    ["ticket", [{ key: "ticket_attention", kind: "work" }]],
  ]);
});

describe("Queries owned by name only, behind the newest page", () => {
  const ROLES = { contracting: ["Contracting"], sales: ["Sales"] } as const;
  /** 240 newer queries of somebody else, then `older` ones with these owners. */
  const active = async (
    role: keyof typeof ROLES,
    older: Partial<Doc<"queries">>[],
    dateRange?: Period
  ) => {
    const w = await world("owner", true);
    await setRoles(w, [...ROLES[role]]);
    await w.t.run(async (ctx) => {
      const add = (createdAt: number, fields: Partial<Doc<"queries">>) =>
        ctx.db.insert("queries", {
          clientName: "Acme",
          contractingStatus: "Query Received",
          createdAt,
          createdBy: "someone",
          paxCount: 2,
          queryCode: "Q",
          queryType: "MICE",
          salesStatus: "Proposal in discussion",
          travelType: "Domestic Travel",
          updatedAt: NOW,
          ...fields,
        });
      await Promise.all(older.map((fields) => add(NOW - DAY, fields)));
      await Promise.all(Array.from({ length: 240 }, () => add(NOW, {})));
    });
    const { metrics, partialTotals } = await w.actor.query(api.crm.dashboard.getPortalSummary, {
      dateRange,
      referenceDate: "2026-12-22",
      referenceNow: NOW,
    });
    return [metrics.activeQueries, partialTotals.includes("activeQueries")];
  };
  const me = "https://group-writes.test|owner";
  const both = { contractingOwnerName: " OWNER ", salesOwnerName: "Owner" };

  test.each(["sales", "contracting"] as const)(
    "%s: each counts once, by any name or id",
    async (role) => {
      const rows = [
        { salesOwnerName: "owner" },
        { contractingOwnerName: "Owner" },
        both,
        { ...both, createdBy: me },
        { ...both, salesOwnerId: me },
        { salesOwnerName: "Somebody else" },
      ];
      expect(await active(role, rows)).toEqual([5, false]);
      // Yesterday they were all made; today none was.
      expect(await active(role, rows, { from: "2026-12-22", to: "2026-12-22" })).toEqual([
        0,
        false,
      ]);
      expect(await active(role, rows, { from: "2026-12-21", to: "2026-12-21" })).toEqual([
        5,
        false,
      ]);
    }
  );

  test.each([
    ["salesOwnerName", 479, false],
    ["salesOwnerName", 480, true],
    ["contractingOwnerName", 479, false],
    ["contractingOwnerName", 480, true],
  ] as const)("%s on %i queries: says it is cut is %s", async (field, count, cut) => {
    const rows = Array.from({ length: count }, () => ({ [field]: "Owner" }));
    expect(await active("sales", rows)).toEqual([count, cut]);
  });
});
