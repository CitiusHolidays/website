import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://travel-calendar.test";
const DECEMBER = { from: "2026-12-01", to: "2026-12-31" };

type Role = Doc<"staffUsers">["roles"][number];
type Dates = Partial<Record<"travelEndDate" | "travelStartDate", string>>;

async function setup(roles: Role[]) {
  const t = convexTest({ modules, schema, transactionLimits: true });
  const staff = async (name: string, staffRoles: Role[]) => {
    const authUserId = `${ISSUER}|${name}`;
    await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: 100,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles: staffRoles,
        updatedAt: 100,
      })
    );
    return t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: authUserId });
  };
  const insert = (rows: Partial<Doc<"queries">>[]) =>
    t.run(async (ctx) => {
      for (const [index, row] of rows.entries()) {
        await ctx.db.insert("queries", {
          clientName: "Acme",
          contractingStatus: "Query Received",
          createdAt: 100,
          createdBy: `${ISSUER}|someone`,
          paxCount: 2,
          queryCode: `Q-${String(index).padStart(4, "0")}`,
          queryType: "MICE",
          salesStatus: "Proposal in discussion",
          travelType: "Domestic Travel",
          updatedAt: 100,
          ...row,
        });
      }
    });
  return { actor: await staff("reader", roles), insert, staff, t };
}

/** Every mix of type, sales status, contracting status and lead stage, half of them the reader's. */
function mixedQueries(dates: Dates): Partial<Doc<"queries">>[] {
  const mixes = (["MICE", "Cement"] as const).flatMap((queryType) =>
    (["Proposal in discussion", "Order Confirmed", "Order Lost"] as const).flatMap((salesStatus) =>
      (["Query Received", "Order Confirmed", "Order Lost"] as const).flatMap((contractingStatus) =>
        ([undefined, "Inquiry", "Lost"] as const).map((leadStage) => ({
          contractingStatus,
          leadStage,
          queryType,
          salesStatus,
        }))
      )
    )
  );
  return mixes.map((mix, index) => {
    const clientName = index % 4 < 2 ? "Acme" : "Zenith";
    return {
      ...dates,
      ...mix,
      clientName,
      createdAt: index % 3 === 0 ? 100 : 200,
      createdBy: `${ISSUER}|${index % 2 === 0 ? "reader" : "someone"}`,
      listSearchText: clientName.toLowerCase(),
      queryCode: `Q-${String(index).padStart(4, "0")}`,
    };
  });
}

test("the calendar and the undated count show exactly the queries the Queries list shows", async () => {
  const filters = [
    {},
    { historyScope: "active" },
    { historyScope: "lost" },
    { contractingStatus: "Order Lost" },
    { contractingStatus: "Order Lost", historyScope: "lost" },
    { contractingStatus: "Order Lost", historyScope: "active" },
    { contractingStatus: "Order Confirmed", historyScope: "lost" },
    { salesStatus: "Order Confirmed" },
    { historyScope: "active", salesStatus: "Order Lost" },
    { leadStage: "Lost" },
    { leadStage: "Inquiry", queryType: "Cement" },
    { queryType: "MICE" },
    { createdAtFrom: 150 },
    { createdAtTo: 100, queryType: "Cement" },
    { createdAtFrom: 200, createdAtTo: 200, search: "acme" },
    { queryType: "MICE", search: "acme" },
    { historyScope: "lost", search: "  zenith " },
  ] as const;
  const roles: Role[] = [
    "Directors",
    "Director Cement",
    "Sales Head",
    "Sales",
    "Sales Cement",
    "Contracting",
    "Contracting Cement",
    "Operations",
    "Ticketing",
    "Accounts",
    "Finance",
    "Tour Manager",
  ];
  const dated = await setup(["Admin"]);
  const undated = await setup(["Admin"]);
  await dated.insert(mixedQueries({ travelStartDate: "2026-12-10" }));
  await undated.insert(mixedQueries({ travelStartDate: "" }));
  for (const { t } of [dated, undated]) {
    await t.run((ctx) =>
      ctx.db.insert("crmListSearchReadiness", {
        ready: true,
        table: "queries",
        updatedAt: 100,
        version: 2,
      })
    );
  }
  let nonEmpty = 0;
  for (const role of roles) {
    // The reader owns half the rows, so each role signs in as that one person.
    for (const { t } of [dated, undated]) {
      await t.run(async (ctx) => {
        const reader = await ctx.db.query("staffUsers").first();
        if (reader) {
          await ctx.db.patch("staffUsers", reader._id, { roles: [role] });
        }
      });
    }
    for (const filter of filters) {
      const list = await dated.actor.query(api.crm.queries.listPage, {
        ...filter,
        paginationOpts: { cursor: null, numItems: 100 },
      });
      expect(list.isDone).toBe(true);
      const expected = list.page.map(({ queryCode }) => queryCode).sort();
      const calendar = await dated.actor.query(api.crm.queries.travelCalendar, {
        ...filter,
        ...DECEMBER,
      });
      const count = await undated.actor.query(api.crm.queries.travelCalendarUndated, filter);
      expect({
        calendar: calendar.rows.map(({ queryCode }) => queryCode),
        count,
        filter,
        role,
      }).toEqual({
        calendar: expected,
        count: { count: expected.length, moreExist: false },
        filter,
        role,
      });
      nonEmpty += Number(expected.length > 0);
    }
  }
  expect(nonEmpty).toBeGreaterThan(100);
});

test("staff without a query, contracting or Job Card permission are refused, like the list", async () => {
  const { actor, t } = await setup(["HR"]);
  await expect(actor.query(api.crm.queries.travelCalendar, DECEMBER)).rejects.toThrow("FORBIDDEN");
  await expect(actor.query(api.crm.queries.travelCalendarUndated, {})).rejects.toThrow("FORBIDDEN");
  await expect(t.query(api.crm.queries.travelCalendar, DECEMBER)).rejects.toThrow();
  await expect(t.query(api.crm.queries.travelCalendarUndated, {})).rejects.toThrow();
});

test("trips appear on every day they touch the range, by either date", async () => {
  const { actor, insert } = await setup(["Directors"]);
  const trips: [string, Dates, [string, string] | null][] = [
    ["A-before", { travelEndDate: "2026-11-30", travelStartDate: "2026-11-25" }, null],
    [
      "B-ends-first-day",
      { travelEndDate: "2026-12-01", travelStartDate: "2026-11-25" },
      ["2026-11-25", "2026-12-01"],
    ],
    [
      "C-spans",
      { travelEndDate: "2027-01-10", travelStartDate: "2026-11-20" },
      ["2026-11-20", "2027-01-10"],
    ],
    ["D-start-only", { travelStartDate: "2026-12-05" }, ["2026-12-05", "2026-12-05"]],
    [
      "E-end-only",
      { travelEndDate: "2026-12-06", travelStartDate: "" },
      ["2026-12-06", "2026-12-06"],
    ],
    [
      "F-inside",
      { travelEndDate: "2026-12-12", travelStartDate: "2026-12-08" },
      ["2026-12-08", "2026-12-12"],
    ],
    [
      "G-ends-before-it-starts",
      { travelEndDate: "2026-12-02", travelStartDate: "2026-12-20" },
      ["2026-12-20", "2026-12-20"],
    ],
    [
      "H-unreadable-end",
      { travelEndDate: "soon", travelStartDate: "2026-12-21" },
      ["2026-12-21", "2026-12-21"],
    ],
    [
      "I-starts-last-day",
      { travelEndDate: "2027-01-04", travelStartDate: "2026-12-31" },
      ["2026-12-31", "2027-01-04"],
    ],
    ["J-after", { travelEndDate: "2027-01-04", travelStartDate: "2027-01-01" }, null],
    ["K-start-only-before", { travelStartDate: "2026-11-30" }, null],
  ];
  await insert(trips.map(([queryCode, dates]) => ({ queryCode, ...dates })));
  const result = await actor.query(api.crm.queries.travelCalendar, DECEMBER);
  expect(result.rows.map((row) => [row.queryCode, row.firstDay, row.lastDay])).toEqual(
    trips
      .flatMap(([code, , days]) => (days ? [[code, ...days]] : []))
      .sort((left, right) => left[1].localeCompare(right[1]))
  );
  expect(result).toMatchObject({ moreExist: false, unreadable: 0 });
  expect(await actor.query(api.crm.queries.travelCalendarUndated, {})).toEqual({
    count: 0,
    moreExist: false,
  });
  const { rows } = await actor.query(api.crm.queries.travelCalendar, {
    from: "2026-12-10",
    to: "2026-12-10",
  });
  expect(rows.map(({ queryCode }) => queryCode)).toEqual(["C-spans", "F-inside"]);
});

test("every query without a usable date is counted by a month or by the undated count, never both", async () => {
  const { actor, insert } = await setup(["Directors"]);
  await insert([
    {},
    { travelEndDate: "", travelStartDate: "" },
    { travelStartDate: "TBD" },
    { travelStartDate: "25/12/2026" },
    { travelEndDate: "end of year", travelStartDate: "12/25/2026" },
  ]);
  expect(await actor.query(api.crm.queries.travelCalendar, DECEMBER)).toEqual({
    moreExist: false,
    rows: [],
    unreadable: 0,
  });
  await insert([
    { travelStartDate: "2026/12/25" },
    { travelStartDate: "2026-12-32" },
    { travelEndDate: "2026-12-1", travelStartDate: "" },
  ]);
  expect(await actor.query(api.crm.queries.travelCalendar, DECEMBER)).toEqual({
    moreExist: false,
    rows: [],
    unreadable: 3,
  });
  expect(await actor.query(api.crm.queries.travelCalendarUndated, {})).toEqual({
    count: 5,
    moreExist: false,
  });
});

test("ranges must be real dates, in order, and at most 62 days", async () => {
  const { actor } = await setup(["Directors"]);
  const read = (from: string, to: string) =>
    actor.query(api.crm.queries.travelCalendar, { from, to });
  await expect(read("2026-12-01", "31/12/2026")).rejects.toThrow("valid reference date");
  await expect(read("2026-12-02", "2026-12-01")).rejects.toThrow("1 to 62 days");
  await expect(read("2026-12-01", "2027-02-01")).rejects.toThrow("1 to 62 days");
  await expect(read("2026-12-01", "2027-01-31")).resolves.toMatchObject({ rows: [] });
});

test("the row and read limits set moreExist", async () => {
  const { actor, insert, staff } = await setup(["Directors"]);
  const sales = await staff("sales", ["Sales"]);
  const dated = (count: number) =>
    Array.from({ length: count }, () => ({ travelStartDate: "2026-12-10" }));
  const missing = (count: number) => Array.from({ length: count }, () => ({}));
  await insert([...dated(200), ...missing(400)]);
  const full = await actor.query(api.crm.queries.travelCalendar, DECEMBER);
  expect([full.rows.length, full.moreExist]).toEqual([200, false]);
  expect(await actor.query(api.crm.queries.travelCalendarUndated, {})).toEqual({
    count: 400,
    moreExist: false,
  });

  await insert([...dated(1), ...missing(1)]);
  const over = await actor.query(api.crm.queries.travelCalendar, DECEMBER);
  expect([over.rows.length, over.moreExist]).toEqual([200, true]);
  expect(await actor.query(api.crm.queries.travelCalendarUndated, {})).toEqual({
    count: 400,
    moreExist: true,
  });
  // 201 rows were read in full, so a person who can see none of them is told there are none.
  expect(await sales.query(api.crm.queries.travelCalendar, DECEMBER)).toMatchObject({
    moreExist: false,
    rows: [],
  });
  await insert(dated(200));
  expect(await sales.query(api.crm.queries.travelCalendar, DECEMBER)).toMatchObject({
    moreExist: true,
    rows: [],
  });
});
