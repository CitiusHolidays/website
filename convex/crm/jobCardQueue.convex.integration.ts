import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://job-card-queue.test";
const PAGE_SIZE = 50;

type Role = Doc<"staffUsers">["roles"][number];

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let clock = 1000;
  const staff = async (name: string, roles: Role[]) => {
    const authUserId = `${ISSUER}|${name}`;
    await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: 1000,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: 1000,
      })
    );
    return t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: authUserId });
  };
  /** Each order is newer than the one before it. */
  const orders = (count: number, prefix: string, fields: Partial<Doc<"queries">> = {}) =>
    t.run(async (ctx) => {
      const ids: Doc<"queries">["_id"][] = [];
      for (let index = 1; index <= count; index += 1) {
        clock += 1;
        ids.push(
          await ctx.db.insert("queries", {
            clientName: "Acme",
            contractingStatus: "Order Confirmed",
            createdAt: clock,
            createdBy: "someone-else",
            paxCount: 10,
            queryCode: `${prefix}-${String(index).padStart(3, "0")}`,
            queryType: "MICE",
            salesStatus: "Order Confirmed",
            travelType: "Domestic Travel",
            updatedAt: clock,
            ...fields,
          })
        );
      }
      return ids;
    });
  const openJobCard = (queryId: Doc<"queries">["_id"], linkOnQuery: boolean) =>
    t.run(async (ctx) => {
      const jobCode = `JC-${queryId}`;
      const jobCardId = await ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 10,
        createdAt: 1000,
        createdBy: "someone-else",
        jobCode,
        queryId,
        status: "Open",
        updatedAt: 1000,
      });
      if (linkOnQuery) {
        await ctx.db.patch("queries", queryId, {
          jobCardPreview: { jobCardCode: jobCode, jobCardId },
        });
      }
      return jobCardId;
    });
  return { openJobCard, orders, staff, t };
}

type Actor = Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>;
type Filters = Omit<Parameters<typeof queuePage>[1], "cursor">;

const queuePage = (
  actor: Actor,
  {
    cursor,
    ...filters
  }: {
    createdAtFrom?: number;
    createdAtTo?: number;
    cursor: string | null;
    queryType?: Doc<"queries">["queryType"];
    search?: string;
  }
) =>
  actor.query(api.crm.queries.listPage, {
    ...filters,
    needsJobCard: true,
    paginationOpts: { cursor, numItems: PAGE_SIZE },
  });

async function queuePages(actor: Actor, filters: Filters = {}) {
  const pages: string[][] = [];
  let cursor: string | null = null;
  for (;;) {
    const page: Awaited<ReturnType<typeof queuePage>> = await queuePage(actor, {
      ...filters,
      cursor,
    });
    pages.push(page.page.map((row) => row.queryCode));
    if (page.isDone) {
      return pages;
    }
    cursor = page.continueCursor;
  }
}

const codes = (prefix: string, from: number, to: number) =>
  Array.from(
    { length: from - to + 1 },
    (_, index) => `${prefix}-${String(from - index).padStart(3, "0")}`
  );

test("the first page is full of orders that need a Job Card, however many newer queries exist", async () => {
  const f = setup();
  const accounts = await f.staff("accounts", ["Accounts"]);
  await f.orders(60, "WAITING");
  for (const queryId of await f.orders(450, "OPENED")) {
    await f.openJobCard(queryId, true);
  }
  await f.orders(120, "ENQUIRY", {
    contractingStatus: "Proposal sent",
    salesStatus: "Proposal in discussion",
  });

  expect(await queuePages(accounts)).toEqual([codes("WAITING", 60, 11), codes("WAITING", 10, 1)]);
});

test("an order whose Job Card is not yet recorded on the Query is never offered", async () => {
  const f = setup();
  const [accounts, [linked, unrecorded]] = await Promise.all([
    f.staff("accounts", ["Accounts"]),
    f.orders(3, "ORDER"),
  ]);
  await Promise.all([f.openJobCard(linked, true), f.openJobCard(unrecorded, false)]);

  expect(await queuePages(accounts)).toEqual([["ORDER-003"]]);
});

test("the queue keeps the caller's query scope", async () => {
  const f = setup();
  await f.orders(2, "OTHER");
  const [director, sales, cement] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.staff("sales", ["Sales"]),
    f.staff("cement", ["Sales Cement"]),
  ]);
  await f.orders(1, "OWN", { createdBy: `${ISSUER}|sales` });
  await f.orders(1, "CEMENT", { createdBy: `${ISSUER}|cement`, queryType: "Cement" });

  expect((await queuePages(director)).flat()).toHaveLength(4);
  expect((await queuePages(sales)).flat()).toEqual(["OWN-001"]);
  expect((await queuePages(cement)).flat()).toEqual(["CEMENT-001"]);
  const hr = await f.staff("hr", ["HR"]);
  await expect(queuePages(hr)).rejects.toThrow("FORBIDDEN");
});

test("search, query type and period narrow the queue", async () => {
  const f = setup();
  const accounts = await f.staff("accounts", ["Accounts"]);
  await f.t.run((ctx) =>
    ctx.db.insert("crmListSearchReadiness", {
      ready: true,
      table: "queries",
      updatedAt: 1000,
      version: 2,
    })
  );
  for (const queryId of await f.orders(PAGE_SIZE, "OPENED", { listSearchText: "beach" })) {
    await f.openJobCard(queryId, true);
  }
  await f.orders(2, "BEACH", { listSearchText: "beach" });
  await f.orders(1, "FIT", { listSearchText: "beach", queryType: "FIT" });
  await f.orders(1, "ENQUIRY", {
    listSearchText: "beach",
    salesStatus: "Proposal in discussion",
  });
  await f.orders(1, "HILLS", { listSearchText: "hills" });

  const [firstPage] = await queuePages(accounts, { search: "beach" });
  expect(firstPage.sort()).toEqual(["BEACH-001", "BEACH-002", "FIT-001"]);
  expect((await queuePages(accounts, { queryType: "FIT" })).flat()).toEqual(["FIT-001"]);
  expect((await queuePages(accounts, { createdAtFrom: 1052, createdAtTo: 1053 })).flat()).toEqual([
    "FIT-001",
    "BEACH-002",
  ]);
});
