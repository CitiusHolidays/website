import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import { NOW, type Who, type World, world } from "./groupWrites.fixture";
import { publishWorkNotification } from "./lib/notifications";
import { jobCardRecordGrant } from "./lib/recordScope";
import { ROLE_PERMISSIONS } from "./lib/rolePolicy";
import { isHead } from "./lib/staffAccess";
import { METRIC_VERSION } from "./metricAggregates";
import { syncProjection } from "./metricProjection";
import type { NotificationWorkKey } from "./notificationWorkAudience";

// Synthetic data only. What the home counts, and who hears of a ticket, for a person who has one
// group of a trip: group A of the fixture. Group B, and rows without a traveller, are not theirs.

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const summaryOf = ({ actor }: World) =>
  actor.query(api.crm.dashboard.getPortalSummary, {
    referenceDate: "2026-12-22",
    referenceNow: NOW,
  });

/** Published totals: of the whole company, and of the trip, which has six travellers, all ready. */
const publishTotals = (w: World) =>
  w.t.run(async (ctx) => {
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
    const whole = {
      "jobCards.open": 70,
      "tickets.pending": 70,
      "tickets.status.Pending Issue": 70,
      "travellers.ticketIssued": 6,
      "travellers.total": 6,
      "travellers.visaApproved": 6,
      "visas.pending": 70,
    };
    await Promise.all(
      ["all", "cement", `job:${w.jobCardId}`].flatMap((scope) =>
        (
          [
            ["month", "2026-12"],
            ["day", "2026-12-22"],
          ] as const
        ).map(([periodType, periodKey]) =>
          ctx.db.insert("crmMetricBuckets", {
            periodKey,
            periodType,
            scope,
            updatedAt: NOW,
            values: whole,
          })
        )
      )
    );
  });

/** More assignments on the trip than are read, so nobody's group can be told. */
const assignTooMany = (w: World) =>
  w.t.run(async (ctx) => {
    await Promise.all(
      Array.from({ length: 501 }, (_, index) =>
        ctx.db.insert("tourManagerAssignments", {
          callingStatus: "Pending",
          createdAt: NOW,
          createdBy: "someone",
          jobCardId: w.jobCardId,
          name: `Colleague ${index}`,
          status: "Inactive",
          updatedAt: NOW,
        })
      )
    );
  });
const MANY = { databaseQueries: 100_000, documentsWritten: 100_000 };

const PENDING: [Who, { ticketsPending: number; travellers: number; visaPending: number }][] = [
  ["tourManager", { ticketsPending: 2, travellers: 2, visaPending: 1 }],
  ["oneGroup", { ticketsPending: 2, travellers: 2, visaPending: 1 }],
  ["oneGroupHead", { ticketsPending: 2, travellers: 2, visaPending: 1 }],
  ["wholeTrip", { ticketsPending: 5, travellers: 6, visaPending: 3 }],
  ["owner", { ticketsPending: 5, travellers: 6, visaPending: 3 }],
];

/** Stores the totals of the trip as the scheduled job does, from its own tickets and PNRs. */
const publishTripTotals = (w: World) =>
  w.t.run(async (ctx) => {
    await ctx.db.insert("crmMetricPublications", {
      generation: 1,
      key: "global",
      metricVersion: METRIC_VERSION,
      publishedAt: NOW,
    });
    const [tickets, pnrs] = await Promise.all([
      ctx.db.query("tickets").collect(),
      ctx.db.query("pnrs").collect(),
    ]);
    const sources = [
      ...tickets.map((row) => ["tickets", row] as const),
      ...pnrs.map((row) => ["pnrs", row] as const),
    ];
    // One after the other, as the job does it: each one adds to the totals of the ones before.
    await sources.reduce(async (earlier, [table, row]) => {
      await earlier;
      await syncProjection(ctx, table, row._id, row);
    }, Promise.resolve());
  });

describe("The Ticket Dashboard", () => {
  test.each(["tourManager", "oneGroup", "wholeTrip", "owner"] as const)(
    "%s reads the totals of the tickets and PNRs that the lists show",
    async (who) => {
      const w = await world(who);
      await publishTripTotals(w);
      const paginationOpts = { cursor: null, numItems: 100 };
      const [totals, tickets, pnrs] = await Promise.all([
        w.actor.query(api.crm.ticketing.dashboard, { referenceNow: NOW }),
        w.actor.query(api.crm.ticketing.listTickets, { paginationOpts }),
        w.actor.query(api.crm.ticketing.listPnrs, { paginationOpts }),
      ]);
      const listed = (status: string) =>
        tickets.page.filter(({ ticketStatus }) => ticketStatus === status).length;
      expect(tickets.page.length).toBeGreaterThan(0);
      expect(totals).toMatchObject({
        aggregateCoverage: { complete: true },
        issued: listed("Issued"),
        pending: listed("Pending Issue"),
        pnrCount: pnrs.page.length,
      });
    }
  );
});

describe("The totals of the home", () => {
  test.each(PENDING)("%s counts what the lists show: %j", async (who, expected) => {
    const { metrics, partialTotals, progress } = await summaryOf(await world(who));
    expect({
      ticketsPending: metrics.ticketsPending,
      travellers: progress.rooming.total,
      visaPending: metrics.visaPending,
    }).toEqual(expected);
    expect(partialTotals).toEqual([]);
  });

  test.each([
    ["tourManager", { pax: 1, ticketProgress: 50, visaProgress: 0 }],
    ["oneGroup", { pax: 1, ticketProgress: 50, visaProgress: 0 }],
    ["wholeTrip", { pax: 2, ticketProgress: 100, visaProgress: 100 }],
    ["owner", { pax: 2, ticketProgress: 100, visaProgress: 100 }],
  ] as const)("with published totals, a trip of %s is %j", async (who, expected) => {
    const w = await world(who);
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      await ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2026-12-28" });
      await ctx.db.patch("travellers", w.mine.travellerId, { ticketStatus: "Issued" });
    });
    const { activeTours, upcomingDepartures } = await summaryOf(w);
    const [tour] = activeTours.filter(({ id }) => id === w.jobCardId);
    expect(tour).toMatchObject(expected);
    expect(upcomingDepartures).toMatchObject([{ id: w.jobCardId, pax: expected.pax }]);
  });

  test("a Head with one group gets no stored total of the department for its travellers", async () => {
    const stored = async (who: Who) => {
      const w = await world(who);
      await publishTotals(w);
      const { metrics, partialTotals, progress, ticketingStats } = await summaryOf(w);
      expect(partialTotals).toEqual([]);
      return [
        metrics.ticketsPending,
        ticketingStats.onHold,
        metrics.visaPending,
        progress.tickets.total,
        metrics.jobCardsOpen,
      ];
    };
    // Their department's Job Cards stay the stored figure, as for every Head.
    expect(await stored("oneGroupHead")).toEqual([2, 2, 1, 2, 70]);
    expect(await stored("head")).toEqual([70, 70, 70, 6, 70]);
  });

  test("a Head with one group is told when the tickets behind the count were cut", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      await Promise.all(
        Array.from({ length: 240 }, () =>
          ctx.db.insert("tickets", {
            createdAt: NOW + 1,
            createdBy: "someone",
            jobCardId: w.otherJobCardId,
            paymentType: "Company Paid",
            ticketStatus: "Pending Issue",
            updatedAt: NOW,
          })
        )
      );
    });
    expect((await summaryOf(w)).partialTotals).toEqual(["ticketsPending"]);
  });

  test("a query that was not read yet and opens the whole trip keeps the whole counts", async () => {
    const w = await world("tourManager");
    await w.t.run(async (ctx) => {
      const queryId = await ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Order Confirmed",
        createdAt: NOW,
        createdBy: "someone",
        paxCount: 2,
        queryCode: "Q-1",
        queryType: "FIT",
        salesStatus: "Order Confirmed",
        ticketingOwnerId: w.staffId,
        travelType: "Domestic Travel",
        updatedAt: NOW,
      });
      await ctx.db.patch("jobCards", w.jobCardId, { queryId });
    });
    expect((await summaryOf(w)).metrics.ticketsPending).toBe(5);
  });

  test("a trip whose groups cannot be told shows none of its rows, and the home still opens", async () => {
    const w = await world("tourManager", MANY);
    await assignTooMany(w);
    const { metrics, ticketAttentionQueue } = await summaryOf(w);
    expect([metrics.ticketsPending, metrics.visaPending, ticketAttentionQueue]).toEqual([0, 0, []]);
  });
});

const DAY = 24 * 60 * 60 * 1000;
const TODAY = { from: "2026-12-22", to: "2026-12-22" };
const setRoles = (w: World, roles: Doc<"staffUsers">["roles"]) =>
  w.t.run((ctx) => ctx.db.patch("staffUsers", w.staffId, { roles }));
/** The counts of what one group has, and which of them are said to be cut. */
const groupCounts = async ({ actor }: World, dateRange?: typeof TODAY) => {
  const { metrics, partialTotals, progress } = await actor.query(
    api.crm.dashboard.getPortalSummary,
    { dateRange, referenceDate: "2026-12-22", referenceNow: NOW }
  );
  return {
    counts: [metrics.ticketsPending, progress.rooming.total, metrics.visaPending],
    cut: partialTotals.filter((total) => GROUP_TOTALS.includes(total)),
  };
};
const GROUP_TOTALS = ["ticketsPending", "travellers", "visaPending"];
const OWN = { counts: [2, 2, 1], cut: [] };
const addJobCards = (w: World, count: number, createdAt: number) =>
  w.t.run((ctx) =>
    Promise.all(
      Array.from({ length: count }, (_, index) =>
        ctx.db.insert("jobCards", {
          clientName: "Acme",
          confirmedPax: 2,
          createdAt,
          createdBy: "someone",
          jobCode: `JC-MORE-${index}`,
          status: "Open",
          updatedAt: NOW,
        })
      )
    )
  );

// SAFETY: the keys of the closed role table are exactly the staff roles.
const ROLES = Object.keys(ROLE_PERMISSIONS) as Doc<"staffUsers">["roles"];
/** The Tour Manager role with every other role, and with every two of them. */
const ROLE_SETS = ROLES.flatMap((one, index) =>
  ROLES.slice(index).map((other) => [...new Set(["Tour Manager" as const, one, other])])
);

describe("Every set of roles with the Tour Manager role, for a person with one group", () => {
  const SITUATIONS: [string, (w: World) => Promise<void>, typeof TODAY | undefined][] = [
    ["a new trip", async () => undefined, undefined],
    [
      "a trip opened before the period",
      (w) => w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, { createdAt: NOW - 60 * DAY })),
      TODAY,
    ],
    [
      "a trip behind the newest 240",
      (w) => addJobCards(w, 240, NOW + 1).then(() => undefined),
      undefined,
    ],
  ];
  test.each(SITUATIONS)(
    "%s: the own group, or the whole trip through the office",
    async (_name, change, period) => {
      const w = await world("oneGroup");
      await publishTotals(w);
      await change(w);
      const job = await w.t.run((ctx) => ctx.db.get("jobCards", w.jobCardId));
      const wrong: unknown[] = [];
      let asGroup = 0;
      for (const roles of ROLE_SETS) {
        await setRoles(w, roles);
        const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
        const isGroup = access && job && jobCardRecordGrant(access, job) === "tourManager";
        const seen = await groupCounts(w, period);
        asGroup += isGroup ? 1 : 0;
        const isOwn = JSON.stringify(seen) === JSON.stringify(OWN);
        // Only the office may be shown more than the group. A Head is never shown an unexplained 0;
        // Accounts and Finance can be, with this role or without it: they count the newest pages.
        const isBlank = access && isHead(access) && seen.counts.includes(0) && !seen.cut.length;
        if (isGroup ? !isOwn : isOwn || isBlank) {
          wrong.push({ isGroup, roles, ...seen });
        }
      }
      expect(wrong).toEqual([]);
      expect([asGroup > 50, ROLE_SETS.length > asGroup + 50]).toEqual([true, true]);
    },
    60_000
  );
});

describe("A Head whose one group is of an old trip", () => {
  test("sees its rows, and the trip starts counting nowhere else", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run((ctx) =>
      ctx.db.patch("jobCards", w.jobCardId, {
        createdAt: NOW - 60 * DAY,
        travelStartDate: "2026-12-28",
      })
    );
    const read = () =>
      w.actor.query(api.crm.dashboard.getPortalSummary, {
        dateRange: TODAY,
        referenceDate: "2026-12-22",
        referenceNow: NOW,
      });
    const { activeTours, metrics, ownedWorkSla, upcomingDepartures } = await read();
    expect([metrics.ticketsPending, metrics.visaPending]).toEqual([2, 1]);
    expect([activeTours, upcomingDepartures, metrics.departures30d, ownedWorkSla.items]).toEqual([
      [],
      [],
      0,
      [],
    ]);
    // Without published totals the Job Cards are counted from the page, which it is not on.
    await w.t.run(async (ctx) => {
      const [publication] = await ctx.db.query("crmMetricPublications").collect();
      await ctx.db.delete("crmMetricPublications", publication._id);
    });
    const { metrics: fromRows } = await read();
    expect([fromRows.jobCardsOpen, fromRows.ticketsPending]).toEqual([0, 2]);
  });

  test("a trip behind the newest 240 does not count as a departure or an open trip", async () => {
    const w = await world("oneGroupHead");
    await w.t.run((ctx) =>
      ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2026-12-28" })
    );
    await addJobCards(w, 240, NOW + 1);
    const { activeTours, metrics, upcomingDepartures } = await summaryOf(w);
    expect([metrics.ticketsPending, metrics.jobCardsOpen, metrics.departures30d]).toEqual([
      2, 0, 0,
    ]);
    expect([activeTours, upcomingDepartures]).toEqual([[], []]);
  });

  test("a period leaves out what the group had before it", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run((ctx) => ctx.db.patch("tickets", w.mine.ticketId, { createdAt: NOW - 60 * DAY }));
    expect(await groupCounts(w, TODAY)).toEqual({ counts: [1, 2, 1], cut: [] });
  });

  test("a group that names them without a staff id is found on the newest page", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      for (const { _id, staffId } of await ctx.db.query("tourManagerAssignments").collect()) {
        if (staffId) {
          await ctx.db.patch("tourManagerAssignments", _id, { staffId: undefined });
        }
      }
      await ctx.db.patch("jobCards", w.jobCardId, {
        assignedTourManagerStaffIds: [],
        legacyTourManagerNames: ["onegrouphead"],
      });
    });
    expect(await groupCounts(w)).toEqual(OWN);
  });

  test("beside it, the own group of an older trip that names them without a staff id", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      const travelBatchId = ctx.db.normalizeId("travelBatches", w.elsewhere.travelBatchId);
      await ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "someone",
        jobCardId: w.otherJobCardId,
        name: "oneGroupHead",
        status: "Assigned",
        travelBatchId: travelBatchId ?? undefined,
        updatedAt: NOW,
      });
      await ctx.db.patch("jobCards", w.otherJobCardId, {
        createdAt: NOW - 60 * DAY,
        legacyTourManagerNames: ["onegrouphead"],
      });
      // Of the other trip's two travellers, one is in no group.
      await ctx.db.patch("travellers", w.elsewhere.withoutVisaId, { travelBatchId: undefined });
    });
    expect(await groupCounts(w, TODAY)).toEqual({ counts: [3, 3, 2], cut: [] });
  });

  test("the query of an old trip decides, also when it was not read", async () => {
    const w = await world("oneGroupHead");
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      const queryId = await ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Order Confirmed",
        createdAt: NOW - 60 * DAY,
        createdBy: "someone",
        paxCount: 2,
        queryCode: "Q-1",
        queryType: "Cement",
        salesStatus: "Order Confirmed",
        travelType: "Domestic Travel",
        updatedAt: NOW,
      });
      await ctx.db.patch("jobCards", w.jobCardId, {
        createdAt: NOW - 60 * DAY,
        queryId,
        queryType: undefined,
      });
    });
    expect(await groupCounts(w, TODAY)).toEqual(OWN);
  });

  test("with more assignments than are read, the department's totals are not shown and it says so", async () => {
    const w = await world("oneGroupHead", MANY);
    await publishTotals(w);
    await w.t.run(async (ctx) => {
      for (const { _id, staffId } of await ctx.db.query("tourManagerAssignments").collect()) {
        if (staffId) {
          await ctx.db.delete("tourManagerAssignments", _id);
        }
      }
      await ctx.db.patch("jobCards", w.jobCardId, { assignedTourManagerStaffIds: [] });
      await Promise.all(
        Array.from({ length: 480 }, () =>
          ctx.db.insert("tourManagerAssignments", {
            callingStatus: "Pending",
            createdAt: NOW,
            createdBy: "someone",
            name: "oneGroupHead",
            staffId: w.staffId,
            status: "Assigned",
            updatedAt: NOW,
          })
        )
      );
    });
    expect(await groupCounts(w)).toEqual({ counts: [0, 0, 0], cut: GROUP_TOTALS });
  });

  test("with rows of more old trips than are looked up, it says that the counts are cut", async () => {
    const w = await world("oneGroupHead", MANY);
    await publishTotals(w);
    const jobCardIds = await addJobCards(w, 492, NOW - 60 * DAY);
    await w.t.run(async (ctx) => {
      const traveller = await ctx.db.get("travellers", w.elsewhere.travellerId);
      if (!traveller) {
        throw new Error("no traveller");
      }
      const { _creationTime, _id, ...fields } = traveller;
      const shared = { createdAt: NOW, updatedAt: NOW };
      await Promise.all(
        jobCardIds.map((jobCardId, index) => {
          if (index % 3 === 0) {
            return ctx.db.insert("travellers", { ...fields, jobCardId });
          }
          return index % 3 === 1
            ? ctx.db.insert("tickets", {
                ...shared,
                createdBy: "someone",
                jobCardId,
                paymentType: "Company Paid",
                ticketStatus: "Pending Issue",
              })
            : ctx.db.insert("visaRecords", {
                ...shared,
                jobCardId,
                status: "Not Started",
                travellerId: _id,
                updatedBy: "someone",
              });
        })
      );
    });
    expect((await groupCounts(w, TODAY)).cut).toEqual(GROUP_TOTALS);
  });
});

const claim = makeFunctionReference<
  "mutation",
  { jobId: Id<"notificationEmailOutbox"> },
  Doc<"notificationEmailOutbox"> | null
>("crm/notificationEmailOutbox:claimNotificationEmail");

/** Tells about a piece of work, and says whether this world's person got the bell and the email. */
const tell = (
  w: World,
  key: NotificationWorkKey,
  entity: { entityId: string; entityType: "jobCard" | "ticket" }
) =>
  w.t.run(async (ctx) => {
    await publishWorkNotification(ctx, key, { ...entity, body: "Look at this.", title: "Work" });
    const [bells, emails] = await Promise.all([
      ctx.db.query("notifications").collect(),
      ctx.db.query("notificationEmailOutbox").collect(),
    ]);
    return {
      bell: bells.some(({ recipientStaffId }) => recipientStaffId === w.staffId),
      email: emails.some(({ recipientStaffId }) => recipientStaffId === w.staffId),
    };
  });
const TOLD = { bell: true, email: true };
const NOT_TOLD = { bell: false, email: false };
describe("The bell and the email about a ticket", () => {
  test.each([
    ["oneGroupHead", "mine", TOLD],
    ["oneGroupHead", "theirs", NOT_TOLD],
    ["oneGroupHead", "nobodys", NOT_TOLD],
    ["head", "theirs", TOLD],
    ["head", "nobodys", TOLD],
  ] as const)("%s, a ticket of %s: %j", async (who, whose, told) => {
    const w = await world(who);
    const { ticketId } = w[whose];
    await w.t.run((ctx) => ctx.db.patch("tickets", ticketId, { ticketStatus: "Reissue Required" }));
    const entity = { entityId: ticketId, entityType: "ticket" } as const;
    expect(await tell(w, "ticket_attention", entity)).toEqual(told);
  });

  test("when nobody's group can be told, the one with a group is left out and the work goes on", async () => {
    const w = await world("oneGroupHead", MANY);
    await assignTooMany(w);
    const { ticketId } = w.mine;
    await w.t.run((ctx) => ctx.db.patch("tickets", ticketId, { ticketStatus: "Reissue Required" }));
    const entity = { entityId: ticketId, entityType: "ticket" } as const;
    expect(await tell(w, "ticket_attention", entity)).toEqual(NOT_TOLD);
  });

  test("a queued email is neither sent nor filled in once the traveller is in another group", async () => {
    const w = await world("oneGroupHead");
    const { ticketId, travellerId } = w.mine;
    await w.t.run((ctx) => ctx.db.patch("tickets", ticketId, { ticketStatus: "Reissue Required" }));
    const entity = { entityId: ticketId, entityType: "ticket" } as const;
    expect(await tell(w, "ticket_attention", entity)).toEqual(TOLD);
    const jobId = await w.t.run(async (ctx) => {
      const jobs = await ctx.db.query("notificationEmailOutbox").collect();
      return jobs.find(({ recipientStaffId }) => recipientStaffId === w.staffId)?._id;
    });
    if (!jobId) {
      throw new Error("no email");
    }
    const details = () =>
      w.t.query(internal.crm.notificationEmailDetails.getNotificationEmailDetails, { jobId });
    expect(JSON.stringify(await details())).toContain("Traveller A");
    await w.t.run(async (ctx) => {
      const travelBatchId = ctx.db.normalizeId("travelBatches", w.theirs.travelBatchId);
      await ctx.db.patch("travellers", travellerId, { travelBatchId: travelBatchId ?? undefined });
    });
    await expect(details()).rejects.toThrow("NOTIFICATION_EMAIL_RECIPIENT_ACCESS_CHANGED");
    expect(await w.t.mutation(claim, { jobId })).toBeNull();
  });
});

/** Everybody on the trip is ready, but for one traveller. */
const onlyBlockedBy = (w: World, blocked: Id<"travellers">) =>
  w.t.run(async (ctx) => {
    await ctx.db.patch("jobCards", w.jobCardId, { travelStartDate: "2026-12-28" });
    const travellers = await ctx.db
      .query("travellers")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", w.jobCardId))
      .collect();
    await Promise.all(
      travellers.map(({ _id }) =>
        ctx.db.patch("travellers", _id, {
          passportExpiryDate: _id === blocked ? "2026-12-25" : "2036-12-25",
          ticketStatus: _id === blocked ? "Pending Issue" : "Issued",
          visaStatus: _id === blocked ? "Not Started" : "Approved",
        })
      )
    );
  });

describe.each([
  "departure_14d_ticket_not_ready",
  "departure_14d_visa_not_ready",
  "passport_expiry_blocks_departure",
] as const)("A departure that is held up: %s", (key) => {
  test.each([
    ["oneGroupHead", "mine", TOLD],
    ["oneGroupHead", "theirs", NOT_TOLD],
    ["oneGroupHead", "nobodys", NOT_TOLD],
    ["head", "theirs", TOLD],
  ] as const)("%s, by a traveller of %s: %j", async (who, whose, told) => {
    const w = await world(who);
    await onlyBlockedBy(w, w[whose].travellerId);
    const entity = { entityId: w.jobCardId, entityType: "jobCard" } as const;
    expect(await tell(w, key, entity)).toEqual(told);
  });
});
