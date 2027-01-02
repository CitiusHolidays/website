import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

/** What a proposal may still do once it is with Sales or an order rests on it. Synthetic data only. */
const ISSUER = "https://confirmed-order-proposals.test";
const FIRST_PAGE = { cursor: null, numItems: 50 };
const PRICES = {
  airfarePerPax: 100,
  landCostPerPax: 100,
  sellingPrice: 300,
  taxRate: 5,
  visaCostPerPax: 0,
};

// Scheduled mail and list upkeep wait: nothing here is about them.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

type ProposalId = Id<"proposals">;
type QueryId = Id<"queries">;

async function setup() {
  const t = convexTest({ modules, schema });
  const staffWithRoles = (login: string, roles: Doc<"staffUsers">["roles"]) =>
    t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: `${ISSUER}|${login}`,
        createdAt: 1,
        email: `${login}@example.invalid`,
        emailNormalized: `${login}@example.invalid`,
        name: login,
        roles,
        updatedAt: 1,
      })
    );
  const staff = (login: string, role: Doc<"staffUsers">["roles"][number]) =>
    staffWithRoles(login, [role]);
  const [salesId, spocId, nextSpocId, multiId] = await Promise.all([
    staff("sales", "Sales"),
    staff("spoc", "Contracting"),
    staff("nextSpoc", "Contracting"),
    staffWithRoles("multi", ["Contracting", "Sales"]),
    staff("admin", "Admin"),
    staff("otherSales", "Sales"),
    staff("ticketingHead", "Head of Ticketing"),
  ]);
  const as = (login: string) =>
    t.withIdentity({ issuer: ISSUER, subject: login, tokenIdentifier: `${ISSUER}|${login}` });
  const newQuery = async (clientName: string) => {
    const { id } = await as("admin").mutation(api.crm.queries.create, {
      clientName,
      contractingStaffId: spocId,
      paxCount: 10,
      queryType: "MICE",
      salesOwnerStaffId: salesId,
      travelType: "Domestic Travel",
    });
    return id;
  };
  const newProposal = (...queryIds: QueryId[]) =>
    as("spoc").mutation(api.crm.proposals.create, { ...PRICES, queryIds });
  const send = (proposalId: ProposalId, queryId: QueryId, proposalRevision = 1) =>
    as("spoc").mutation(api.crm.proposals.sendToSales, {
      commandId: crypto.randomUUID(),
      proposalId,
      proposalRevision,
      queryId,
    });
  const confirm = (proposalId: ProposalId, queryId: QueryId) =>
    as("sales").mutation(api.crm.queries.applySalesDecision, {
      commandId: crypto.randomUUID(),
      confirmedPax: 10,
      destination: "Bali",
      proposalId,
      proposalRevision: 1,
      queryId,
      salesStatus: "Order Confirmed",
      travelEndDate: "2027-03-05",
      travelStartDate: "2027-03-01",
    });
  const lose = (queryId: QueryId) =>
    as("sales").mutation(api.crm.queries.applySalesDecision, {
      lostReason: "Price",
      queryId,
      salesStatus: "Order Lost",
    });
  const revise = (proposalId: ProposalId) =>
    as("spoc").mutation(api.crm.proposals.update, { landCostPerPax: 120, proposalId });
  const remove = (proposalId: ProposalId) =>
    as("spoc").mutation(api.crm.proposals.remove, { proposalId });
  const query = async (queryId: QueryId) => {
    const row = await t.run((ctx) => ctx.db.get("queries", queryId));
    if (!row) {
      throw new Error("The query is gone");
    }
    return row;
  };
  const statuses = async (queryId: QueryId) => {
    const { contractingStatus, salesStatus } = await query(queryId);
    return { contractingStatus, salesStatus };
  };
  const sentFor = async (queryId: QueryId, login = "sales") =>
    (await as(login).query(api.crm.proposals.listSentForQuery, { queryId })).map(({ id }) => id);
  /** The queries the list row and the opened record offer to send for. */
  const toSendAs = async (login: string, proposalId: ProposalId) => {
    const [list, detail] = await Promise.all([
      as(login).query(api.crm.proposals.listPage, { paginationOpts: FIRST_PAGE }),
      as(login).query(api.crm.proposals.getDetail, { proposalId }),
    ]);
    const row = list.page.find(({ id }) => id === proposalId);
    expect(detail?.queriesToSend).toEqual(row?.queriesToSend);
    return row?.queriesToSend.map(({ id }) => id);
  };
  const toSend = (proposalId: ProposalId) => toSendAs("spoc", proposalId);
  return {
    as,
    confirm,
    lose,
    multiId,
    newProposal,
    newQuery,
    nextSpocId,
    query,
    remove,
    revise,
    send,
    sentFor,
    spocId,
    statuses,
    t,
    toSend,
    toSendAs,
  };
}

test("Sales Decision is offered a proposal however many newer ones there are", async () => {
  const f = await setup();
  const queryId = await f.newQuery("Oldest");
  const { id } = await f.newProposal(queryId);
  await f.send(id, queryId);
  await f.t.run(async (ctx) => {
    const stored = await ctx.db.get("proposals", id);
    if (!stored) {
      throw new Error("The proposal is missing");
    }
    const { _creationTime, _id, ...proposal } = stored;
    for (let newer = 1; newer <= 60; newer += 1) {
      await ctx.db.insert("proposals", {
        ...proposal,
        createdAt: Date.now() + newer,
        proposalCode: `P-1${newer}`,
      });
    }
  });
  const { page } = await f
    .as("sales")
    .query(api.crm.proposals.listPage, { paginationOpts: FIRST_PAGE });
  expect(page.map((row) => row.id)).not.toContain(id);
  expect(await f.sentFor(queryId)).toEqual([id]);
});

test("Sales Decision is offered a shared proposal for each query it was sent for, at its prices", async () => {
  const f = await setup();
  const [first, second] = [await f.newQuery("One"), await f.newQuery("Two")];
  const { id, proposalCode } = await f.newProposal(first, second);
  await f.send(id, first);
  expect([await f.sentFor(first), await f.sentFor(second)]).toEqual([[id], []]);
  await f.send(id, second);
  expect(
    await f.as("sales").query(api.crm.proposals.listSentForQuery, { queryId: second })
  ).toEqual([
    {
      airfarePerPax: 100,
      id,
      landCostPerPax: 100,
      proposalCode,
      proposalRevision: 1,
      sellingPrice: 300,
      visaCostPerPax: 0,
    },
  ]);
  await f.confirm(id, second);
  expect((await f.query(second)).salesStatus).toBe("Order Confirmed");
});

test("Sales Decision is not offered a revision Sales does not have, nor another person's query", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const { id } = await f.newProposal(queryId);
  expect(await f.sentFor(queryId)).toEqual([]);
  await f.send(id, queryId);
  expect(await f.sentFor(queryId, "otherSales")).toEqual([]);
  await f.revise(id);
  expect(await f.sentFor(queryId)).toEqual([]);
});

test("A shared proposal offers Send to Sales for each query that still waits for it", async () => {
  const f = await setup();
  const [first, second, third] = [
    await f.newQuery("One"),
    await f.newQuery("Two"),
    await f.newQuery("Three"),
  ];
  const { id } = await f.newProposal(first, second, third);
  expect(await f.toSend(id)).toEqual([first, second, third]);
  await f.send(id, first);
  expect(await f.toSend(id)).toEqual([second, third]);
  await f.lose(third);
  expect(await f.toSend(id)).toEqual([second]);
  await f.send(id, second);
  expect(await f.toSend(id)).toEqual([]);
  await f.revise(id);
  expect(await f.toSend(id)).toEqual([first, second]);
});

test("A proposal behind a Confirmed Offer or a Job Card cannot be deleted", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const { id, proposalCode } = await f.newProposal(queryId);
  await f.send(id, queryId);
  await f.confirm(id, queryId);
  const { queryCode } = await f.query(queryId);
  await expect(f.remove(id)).rejects.toThrow(
    `Cannot delete ${proposalCode} because it is the Confirmed Offer of ${queryCode}.`
  );
  const jobCard = await f
    .as("admin")
    .mutation(api.crm.jobCards.createFromQuery, { confirmedPax: 10, queryId });
  await expect(f.remove(id)).rejects.toThrow(
    `Cannot delete ${proposalCode} because Job Card ${jobCard.jobCode} was opened from it.`
  );
});

test("A proposal no order rests on can still be deleted, sent or not", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const { id } = await f.newProposal(queryId);
  await f.send(id, queryId);
  await f.remove(id);
  expect(await f.t.run((ctx) => ctx.db.get("proposals", id))).toBeNull();
});

test("A new Contracting SPOC leaves a decided order, and one with Sales, where it is", async () => {
  const f = await setup();
  const [confirmed, lost, withSales, costing] = [
    await f.newQuery("Confirmed"),
    await f.newQuery("Lost"),
    await f.newQuery("With Sales"),
    await f.newQuery("Costing"),
  ];
  const { id } = await f.newProposal(confirmed, withSales, costing);
  await f.send(id, confirmed);
  await f.send(id, withSales);
  await f.confirm(id, confirmed);
  await f.lose(lost);
  const decided = [confirmed, lost, withSales];
  const before = await Promise.all(decided.map(f.statuses));
  for (const queryId of [...decided, costing]) {
    await f
      .as("admin")
      .mutation(api.crm.queries.assignQueryTeams, { contractingStaffId: f.nextSpocId, queryId });
  }
  expect(await Promise.all(decided.map(f.statuses))).toEqual(before);
  expect(before.map(({ contractingStatus }) => contractingStatus)).toEqual([
    "Order Confirmed",
    "Order Lost",
    "Proposal sent",
  ]);
  expect((await f.query(costing)).contractingStatus).toBe("Query Received");
  expect((await f.query(confirmed)).contractingOwnerId).toBe(f.nextSpocId);
});

test("Revising a shared proposal after one order is confirmed reaches only the other query", async () => {
  const f = await setup();
  const [first, second] = [await f.newQuery("One"), await f.newQuery("Two")];
  const { id, proposalCode } = await f.newProposal(first, second);
  await f.send(id, first);
  await f.confirm(id, first);
  const before = await f.statuses(first);
  await f.revise(id);
  const { queryCode } = await f.query(first);
  await expect(f.send(id, first, 2)).rejects.toThrow(
    `${queryCode} is already confirmed, so ${proposalCode} can't be sent to Sales for it.`
  );
  expect(await f.toSend(id)).toEqual([second]);
  await f.send(id, second, 2);
  expect(await f.statuses(first)).toEqual(before);
  expect((await f.query(second)).contractingStatus).toBe("Proposal sent");
});

test("A lost query is not sent to Sales again", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const { id } = await f.newProposal(queryId);
  await f.lose(queryId);
  await expect(f.send(id, queryId)).rejects.toThrow("is already lost");
  expect((await f.query(queryId)).contractingStatus).toBe("Order Lost");
});

test("Submitting a decided order to Contracting is refused and changes nothing", async () => {
  const f = await setup();
  const [confirmed, lost] = [await f.newQuery("One"), await f.newQuery("Two")];
  const { id } = await f.newProposal(confirmed);
  await f.send(id, confirmed);
  await f.confirm(id, confirmed);
  await f.lose(lost);
  const before = [await f.query(confirmed), await f.query(lost)];
  const submit = (queryId: QueryId) =>
    f.as("sales").mutation(api.crm.queries.submitToContracting, { queryId });
  await expect(submit(confirmed)).rejects.toThrow(
    "is already confirmed, so it can't be submitted to Contracting."
  );
  await expect(submit(lost)).rejects.toThrow(
    "is already lost, so it can't be submitted to Contracting."
  );
  expect([await f.query(confirmed), await f.query(lost)]).toEqual(before);
});

test("A deleted proposal's code is never given to another", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const [first, second] = [await f.newProposal(queryId), await f.newProposal(queryId)];
  await f.remove(second.id);
  await f.remove(first.id);
  const third = await f.newProposal(queryId);
  expect([first, second, third].map(({ proposalCode }) => proposalCode)).toEqual([
    "P-0001",
    "P-0002",
    "P-0003",
  ]);
  await f.remove(third.id);
  expect((await f.newProposal(queryId)).proposalCode).toBe("P-0004");
});

test("Creating a linked proposal leaves a decided legacy query's status untouched", async () => {
  const f = await setup();
  const [confirmed, lost] = await Promise.all([
    f.newQuery("Legacy confirmed"),
    f.newQuery("Legacy lost"),
  ]);
  await f.t.run(async (ctx) => {
    await Promise.all([
      ctx.db.patch("queries", confirmed, {
        contractingStatus: "Query Received",
        salesStatus: "Order Confirmed",
      }),
      ctx.db.patch("queries", lost, {
        contractingStatus: "Query Received",
        salesStatus: "Order Lost",
      }),
    ]);
  });
  await f.newProposal(confirmed, lost);
  expect(await f.statuses(confirmed)).toEqual({
    contractingStatus: "Query Received",
    salesStatus: "Order Confirmed",
  });
  expect(await f.statuses(lost)).toEqual({
    contractingStatus: "Query Received",
    salesStatus: "Order Lost",
  });
});

test("Head of Ticketing is not offered Send to Sales for a proposal they cannot send", async () => {
  const f = await setup();
  const queryId = await f.newQuery("One");
  const { id } = await f.newProposal(queryId);
  expect(await f.toSendAs("spoc", id)).toEqual([queryId]);
  expect(await f.toSendAs("ticketingHead", id)).toEqual([]);
});

test("A non-assigned Sales and Contracting user is not offered Send for another SPOC's proposal", async () => {
  const f = await setup();
  const { id: queryId } = await f.as("admin").mutation(api.crm.queries.create, {
    clientName: "Multi owner",
    contractingStaffId: f.spocId,
    paxCount: 10,
    queryType: "MICE",
    salesOwnerStaffId: f.multiId,
    travelType: "Domestic Travel",
  });
  const { id } = await f.newProposal(queryId);
  expect(await f.toSendAs("spoc", id)).toEqual([queryId]);
  expect(await f.toSendAs("multi", id)).toEqual([]);
});

test("A proposal linked to more than 50 queries still offers Send to Sales for all of them", async () => {
  const f = await setup();
  const first = await f.newQuery("First");
  const { id } = await f.newProposal(first);
  const extra = await f.t.run(async (ctx) => {
    const ids: QueryId[] = [];
    for (let index = 1; index <= 55; index += 1) {
      const queryId = await ctx.db.insert("queries", {
        clientName: `Linked ${index}`,
        contractingOwnerId: f.spocId,
        contractingStatus: "Query Received",
        createdAt: Date.now() + index,
        createdBy: "auth-someone",
        destination: "Bali",
        paxCount: 2,
        queryCode: `Q-L${String(index).padStart(3, "0")}`,
        queryType: "MICE",
        salesOwnerId: "auth-someone",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: Date.now() + index,
      });
      ids.push(queryId);
      await ctx.db.insert("proposalQueryLinks", {
        createdAt: Date.now() + index,
        createdBy: "test",
        proposalId: id,
        queryId,
      });
    }
    return ids;
  });
  expect(await f.toSend(id)).toEqual([first, ...extra]);
});

test("Sales Decision still finds a sent proposal behind more than 100 newer links", async () => {
  const f = await setup();
  const queryId = await f.newQuery("Old sent");
  const { id } = await f.newProposal(queryId);
  await f.send(id, queryId);
  await f.t.run(async (ctx) => {
    const stored = await ctx.db.get("proposals", id);
    if (!stored) {
      throw new Error("The proposal is missing");
    }
    const { _creationTime, _id, ...proposal } = stored;
    for (let newer = 1; newer <= 110; newer += 1) {
      const proposalId = await ctx.db.insert("proposals", {
        ...proposal,
        createdAt: Date.now() + newer,
        proposalCode: `P-2${newer}`,
        status: "Draft",
      });
      await ctx.db.insert("proposalQueryLinks", {
        createdAt: Date.now() + newer,
        createdBy: "test",
        proposalId,
        queryId,
      });
    }
  });
  expect(await f.sentFor(queryId)).toEqual([id]);
});

test("A proposal says how many of its orders are confirmed or lost, in the list and by itself", async () => {
  const f = await setup();
  const [first, second, other] = [
    await f.newQuery("One"),
    await f.newQuery("Two"),
    await f.newQuery("Three"),
  ];
  const [{ id: shared }, { id: single }] = [
    await f.newProposal(first, second),
    await f.newProposal(other),
  ];
  const decisions = async (proposalId: string) => {
    const reader = f.as("admin");
    const [{ page }, read] = await Promise.all([
      reader.query(api.crm.proposals.listPage, { paginationOpts: { cursor: null, numItems: 25 } }),
      reader.query(api.crm.proposals.getDetail, { proposalId }),
    ]);
    const listed = page.find(({ id }) => id === proposalId)?.decisions;
    expect(read?.decisions).toEqual(listed);
    return listed;
  };
  await f.send(shared, first);
  await f.send(shared, second);
  await f.send(single, other);
  expect(await decisions(shared)).toEqual({ confirmed: 0, elsewhere: 0, lost: 0, total: 2 });
  expect(await decisions(single)).toEqual({ confirmed: 0, elsewhere: 0, lost: 0, total: 1 });
  await f.confirm(shared, first);
  await f.lose(other);
  expect(await decisions(shared)).toEqual({ confirmed: 1, elsewhere: 0, lost: 0, total: 2 });
  expect(await decisions(single)).toEqual({ confirmed: 0, elsewhere: 0, lost: 1, total: 1 });
  // Two proposals for one query, confirmed on the second.
  const contested = await f.newQuery("Four");
  const [{ id: left }, { id: chosen }] = [
    await f.newProposal(contested),
    await f.newProposal(contested),
  ];
  await f.send(left, contested);
  await f.send(chosen, contested);
  await f.confirm(chosen, contested);
  expect(await decisions(chosen)).toEqual({ confirmed: 1, elsewhere: 0, lost: 0, total: 1 });
  expect(await decisions(left)).toEqual({ confirmed: 0, elsewhere: 1, lost: 0, total: 1 });
});
