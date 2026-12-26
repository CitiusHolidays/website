import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";

const ISSUER = "https://due-soon.test";
const NOW = 1000;
const TODAY = "2026-12-21";

type Role = Doc<"staffUsers">["roles"][number];
type JobFields = Partial<Doc<"jobCards">>;
type QueryFields = Partial<Doc<"queries">>;
type InvoiceFields = Partial<Doc<"invoices">>;

const EXTERNAL_PROFILE = {
  active: true,
  createdAt: NOW,
  createdBy: "synthetic",
  destinations: [],
  email: "",
  emailNormalized: "",
  experienceSummary: "",
  experienceYears: null,
  name: "Synthetic guest",
  phone: "",
  phoneNormalized: "",
  reportedPastTours: null,
  reportedPastToursNote: "",
  reportedPastToursSource: "staff_recorded" as const,
  updatedAt: NOW,
  updatedBy: "synthetic",
};

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let sequence = 0;
  const next = (prefix: string) => {
    sequence += 1;
    return `${prefix}-${String(sequence).padStart(4, "0")}`;
  };
  const staff = async (name: string, roles: Role[]) => {
    const subject = `auth-${name}`;
    const id = await t.run(async (ctx) => {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: `${ISSUER}|${subject}`,
        createdAt: NOW,
        legacyAuthUserId: subject,
        status: "linked",
        updatedAt: NOW,
      });
      return await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: subject,
        createdAt: NOW,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: NOW,
      });
    });
    const actor = t.withIdentity({
      email: `${name}@example.invalid`,
      issuer: ISSUER,
      subject,
      tokenIdentifier: `${ISSUER}|${subject}`,
    });
    const dueSoon = (referenceDate = TODAY) =>
      actor.query(api.crm.navShortcuts.dueSoon, { referenceDate });
    return { dueSoon, id };
  };
  const job = (fields: JobFields = {}) =>
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        clientName: "Acme",
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "auth-someone",
        jobCode: next("JC"),
        status: "Open",
        updatedAt: NOW,
        ...fields,
      })
    );
  const batch = (jobCardId: Id<"jobCards">, fields: Partial<Doc<"travelBatches">> = {}) =>
    t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode: "B01",
        batchReference: next("BATCH"),
        confirmedPax: 2,
        createdAt: NOW,
        createdBy: "auth-someone",
        jobCardId,
        status: "Open",
        updatedAt: NOW,
        ...fields,
      })
    );
  const enquiry = (fields: QueryFields = {}) =>
    t.run((ctx) =>
      ctx.db.insert("queries", {
        clientName: "Acme",
        contractingStatus: "Query Received",
        createdAt: NOW,
        createdBy: "auth-someone",
        paxCount: 2,
        queryCode: next("Q"),
        queryType: "MICE",
        salesStatus: "Proposal in discussion",
        travelType: "Domestic Travel",
        updatedAt: NOW,
        ...fields,
      })
    );
  const invoice = (jobCardId: Id<"jobCards">, fields: InvoiceFields = {}) =>
    t.run((ctx) =>
      ctx.db.insert("invoices", {
        balanceAmount: 500,
        createdAt: NOW,
        createdBy: "auth-someone",
        expectedAmount: 500,
        hasOutstandingBalance: true,
        invoiceNumber: next("INV"),
        jobCardId,
        receivedAmount: 0,
        status: "Generated",
        updatedAt: NOW,
        ...fields,
      })
    );
  /** Makes someone a tour manager of the Job Card, or of one of its groups. */
  const assign = (
    jobCardId: Id<"jobCards">,
    staffId: Id<"staffUsers">,
    fields: Partial<Doc<"tourManagerAssignments">> = {}
  ) =>
    t.run(async (ctx) => {
      await ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "auth-someone",
        jobCardId,
        name: "Tour manager",
        staffId,
        status: "Assigned",
        updatedAt: NOW,
        ...fields,
      });
      const list = fields.externalProfileId
        ? "externalTourManagerStaffIds"
        : "assignedTourManagerStaffIds";
      await ctx.db.patch("jobCards", jobCardId, { [list]: [staffId] });
    });
  return { assign, batch, enquiry, invoice, job, staff, t };
}

type DueSoon = Awaited<
  ReturnType<Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>["dueSoon"]>
>;
const dates = (result: DueSoon) => result.rows.map(({ date, kind }) => `${kind} ${date}`);

test("each role family sees its own kinds of due work, and staff with none see no sources", async () => {
  const f = setup();
  const jobCardId = await f.job({ travelStartDate: "2026-12-24" });
  await f.enquiry({ travelStartDate: "2026-12-25" });
  await f.invoice(jobCardId, { dueDate: "2026-12-26" });

  const families: [Role, DueSoon["sources"], string[]][] = [
    [
      "Directors",
      ["departures", "queries", "invoices"],
      ["departure 2026-12-24", "query 2026-12-25", "invoice 2026-12-26"],
    ],
    [
      "Operations Head",
      ["departures", "queries", "invoices"],
      ["departure 2026-12-24", "query 2026-12-25", "invoice 2026-12-26"],
    ],
    ["Contracting Head", ["departures", "queries"], ["departure 2026-12-24", "query 2026-12-25"]],
    ["Sales Head", ["queries"], ["query 2026-12-25"]],
    ["Head of Ticketing", ["departures"], ["departure 2026-12-24"]],
    ["Accounts", ["departures", "invoices"], ["departure 2026-12-24", "invoice 2026-12-26"]],
    ["Finance", ["departures", "invoices"], ["departure 2026-12-24", "invoice 2026-12-26"]],
    // These roles reach only records assigned to them, and nothing here is.
    ["Sales", ["queries"], []],
    ["Contracting", ["departures", "queries"], []],
    ["Operations", ["departures"], []],
    ["Ticketing", ["departures"], []],
    ["Tour Manager", ["departures"], []],
    ["Sales Cement", ["queries"], []],
    ["Operations Cement", ["departures"], []],
    [
      "Director Cement",
      ["departures", "queries", "invoices"],
      ["departure 2026-12-24", "query 2026-12-25", "invoice 2026-12-26"],
    ],
    ["HR", [], []],
  ];
  for (const [role, sources, rows] of families) {
    const result = await (await f.staff(role.replaceAll(" ", "-"), [role])).dueSoon();
    expect({ role, rows: dates(result), sources: result.sources }).toEqual({ role, rows, sources });
    expect(result).toMatchObject({ complete: true, gaps: [], moreExist: false });
  }
});

test("staff reach their own assigned work", async () => {
  const f = setup();
  const [sales, operations, tourManager] = await Promise.all([
    f.staff("sales", ["Sales"]),
    f.staff("operations", ["Operations"]),
    f.staff("guide", ["Tour Manager"]),
  ]);
  const [guided] = await Promise.all([
    f.job({ travelStartDate: "2026-12-24" }),
    f.enquiry({ salesOwnerId: `${ISSUER}|auth-sales`, travelStartDate: "2026-12-22" }),
    f.job({ operationsOwnerId: operations.id, travelStartDate: "2026-12-23" }),
  ]);
  await f.assign(guided, tourManager.id);
  // Cement scope applies even to work the person owns.
  const cement = await f.staff("cement", ["Sales Cement"]);
  const salesOwnerId = `${ISSUER}|auth-cement`;
  await f.enquiry({ queryType: "Cement", salesOwnerId, travelStartDate: "2026-12-28" });
  await f.enquiry({ queryType: "MICE", salesOwnerId, travelStartDate: "2026-12-27" });
  expect(dates(await cement.dueSoon())).toEqual(["query 2026-12-28"]);
  expect(dates(await sales.dueSoon())).toEqual(["query 2026-12-22"]);
  expect(dates(await operations.dueSoon())).toEqual(["departure 2026-12-23"]);
  expect(dates(await tourManager.dueSoon())).toEqual(["departure 2026-12-24"]);
});

test("a visitor without a staff session and a malformed reference date are refused", async () => {
  const f = setup();
  const director = await f.staff("director", ["Directors"]);
  await expect(f.t.query(api.crm.navShortcuts.dueSoon, { referenceDate: TODAY })).rejects.toThrow();
  await expect(director.dueSoon("21/12/2026")).rejects.toThrow("valid reference date");
  await expect(director.dueSoon("2026-02-30")).rejects.toThrow("valid reference date");
});

test("today is due, yesterday's departure is not, and yesterday's invoice is overdue", async () => {
  const f = setup();
  const [director, today] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.job({ jobCode: "JC-today", travelStartDate: TODAY }),
  ]);
  await f.job({ travelStartDate: "2026-12-20" });
  await f.enquiry({ travelStartDate: "2026-12-20" });
  const late = await f.invoice(today, {
    balanceAmount: 750,
    dueDate: "2026-12-20",
    invoiceNumber: "INV-late",
  });
  await f.invoice(today, { dueDate: TODAY, invoiceNumber: "INV-today" });
  const result = await director.dueSoon();
  expect(result.rows).toEqual([
    {
      balanceAmount: 750,
      clientName: "Acme",
      code: "INV-late",
      date: "2026-12-20",
      href: `/portal/finance?open=invoice&id=${late}`,
      id: late,
      jobCode: "JC-today",
      kind: "invoice",
      overdue: true,
    },
    expect.objectContaining({ code: "INV-today", overdue: false }),
    {
      clientName: "Acme",
      code: "JC-today",
      date: TODAY,
      destination: "",
      href: `/portal/job-cards/${today}`,
      id: today,
      jobCardId: today,
      kind: "departure",
      overdue: false,
    },
  ]);
  expect(dates(await director.dueSoon("2026-12-22"))).toEqual([
    "invoice 2026-12-20",
    "invoice 2026-12-21",
  ]);
});

test("closed Job Cards, decided queries and settled invoices are left out", async () => {
  const f = setup();
  const [director, closed] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.job({ status: "Closed", travelStartDate: "2026-12-22" }),
  ]);
  await f.batch(closed, { travelStartDate: "2026-12-23" });
  const running = await f.job({ status: "On Tour", travelStartDate: "2026-12-01" });
  await f.batch(running, { status: "Closed", travelStartDate: "2026-12-23" });
  await f.enquiry({ salesStatus: "Order Confirmed", travelStartDate: "2026-12-22" });
  await f.enquiry({ salesStatus: "Order Lost", travelStartDate: "2026-12-22" });
  await f.invoice(running, {
    balanceAmount: 0,
    dueDate: "2026-12-22",
    hasOutstandingBalance: false,
  });
  // Settled before the balance flag existed, and unpaid before it existed.
  await f.invoice(running, {
    balanceAmount: 0,
    dueDate: "2026-12-22",
    hasOutstandingBalance: undefined,
  });
  await f.invoice(running, {
    dueDate: "2026-12-29",
    hasOutstandingBalance: undefined,
    invoiceNumber: "INV-unflagged",
  });
  const result = await director.dueSoon();
  expect(result.rows.map(({ code }) => code)).toEqual(["INV-unflagged"]);
  expect(result.complete).toBe(true);
});

test("a later Travel Batch is its own departure, and the first is not listed twice", async () => {
  const f = setup();
  const [operations, series] = await Promise.all([
    f.staff("operations", ["Operations Head"]),
    f.job({ jobCode: "JC-series", travelStartDate: "2026-12-22" }),
  ]);
  await f.batch(series, { batchReference: "JC-series / B01", travelStartDate: "2026-12-22" });
  await f.batch(series, { batchReference: "JC-series / B02", travelStartDate: "2027-01-05" });
  const started = await f.job({ status: "On Tour", travelStartDate: "2026-12-01" });
  await f.batch(started, { batchReference: "JC-started / B02", travelStartDate: "2026-12-28" });
  const result = await operations.dueSoon();
  expect(result.rows.map(({ code, date }) => [code, date])).toEqual([
    ["JC-series / B01", "2026-12-22"],
    ["JC-started / B02", "2026-12-28"],
    ["JC-series / B02", "2027-01-05"],
  ]);
  expect(result.moreExist).toBe(false);
});

test("a tour manager of some groups sees the departures of those groups only", async () => {
  const f = setup();
  const [guide, lead, office, series] = await Promise.all([
    f.staff("guide", ["Tour Manager"]),
    f.staff("lead", ["Tour Manager"]),
    f.staff("office", ["Operations", "Tour Manager"]),
    f.job({ jobCode: "JC-series", travelStartDate: "2026-12-22" }),
  ]);
  const [first, second, undated] = await Promise.all([
    f.batch(series, { batchReference: "B01", travelStartDate: "2026-12-23" }),
    f.batch(series, { batchReference: "B02", travelStartDate: "2026-12-28" }),
    f.batch(series, { batchReference: "B03" }),
  ]);
  const codes = async ({ dueSoon }: typeof guide) => (await dueSoon()).rows.map(({ code }) => code);

  await f.assign(series, guide.id, { travelBatchId: second });
  expect(await codes(guide)).toEqual(["B02"]);
  await f.assign(series, guide.id, { travelBatchId: first });
  expect(await codes(guide)).toEqual(["B01", "B02"]);
  // A group without a day of its own leaves with the Job Card.
  await f.assign(series, guide.id, { travelBatchId: undated });
  expect(await codes(guide)).toEqual(["JC-series", "B01", "B02"]);

  // The whole trip, by an assignment without a group or by office work on it.
  const everything = ["JC-series", "B01", "B02"];
  await f.assign(series, lead.id);
  expect(await codes(lead)).toEqual(everything);
  await f.assign(series, office.id, { travelBatchId: second });
  expect(await codes(office)).toEqual(["B02"]);
  await f.t.run((ctx) => ctx.db.patch("jobCards", series, { operationsOwnerId: office.id }));
  expect(await codes(office)).toEqual(everything);
});

test("an external tour manager's login sees no other group's departure", async () => {
  const f = setup();
  const [guest, series] = await Promise.all([
    f.staff("guest", ["Tour Manager"]),
    f.job({ jobCode: "JC-series", travelStartDate: "2026-12-22" }),
  ]);
  const [own, externalProfileId] = await Promise.all([
    f.batch(series, { batchReference: "B01", travelStartDate: "2026-12-23" }),
    f.t.run(async (ctx) => {
      const id = await ctx.db.insert("externalTourManagerProfiles", EXTERNAL_PROFILE);
      await ctx.db.patch("staffUsers", guest.id, { externalTourManagerProfileId: id });
      return id;
    }),
    f.batch(series, { batchReference: "B02", travelStartDate: "2026-12-28" }),
  ]);
  await f.assign(series, guest.id, { externalProfileId, travelBatchId: own });
  expect((await guest.dueSoon()).rows.map(({ code }) => code)).toEqual(["B01"]);
});

test("overdue invoices come first but take at most two rows while anything is upcoming", async () => {
  const f = setup();
  const [director, past] = await Promise.all([
    f.staff("director", ["Directors"]),
    f.job({ status: "On Tour", travelStartDate: "2026-11-01" }),
  ]);
  for (const day of ["04", "02", "03", "01", "05", "06"]) {
    await f.invoice(past, { dueDate: `2026-12-${day}` });
  }
  const overdueOnly = await director.dueSoon();
  expect(dates(overdueOnly)).toEqual([
    "invoice 2026-12-01",
    "invoice 2026-12-02",
    "invoice 2026-12-03",
    "invoice 2026-12-04",
    "invoice 2026-12-05",
  ]);
  expect(overdueOnly).toMatchObject({ complete: true, moreExist: true });

  for (const day of ["25", "24", "23", "26"]) {
    await f.job({ travelStartDate: `2026-12-${day}` });
  }
  const mixed = await director.dueSoon();
  expect(mixed.rows.map(({ date, overdue }) => [date, overdue])).toEqual([
    ["2026-12-01", true],
    ["2026-12-02", true],
    ["2026-12-23", false],
    ["2026-12-24", false],
    ["2026-12-25", false],
  ]);
  expect(mixed.moreExist).toBe(true);
});

test("exactly five rows is everything; a sixth sets moreExist", async () => {
  const f = setup();
  const operations = await f.staff("ticketing", ["Head of Ticketing"]);
  for (const day of ["22", "23", "24", "25", "26"]) {
    await f.job({ travelStartDate: `2026-12-${day}` });
  }
  expect(await operations.dueSoon()).toMatchObject({ complete: true, moreExist: false });
  await f.job({ travelStartDate: "2026-12-27" });
  const result = await operations.dueSoon();
  expect(result.rows).toHaveLength(5);
  expect(result).toMatchObject({ complete: true, moreExist: true });
});

test("a date that cannot be read makes the list say it is incomplete, for those who can see it", async () => {
  for (const travelStartDate of [
    "25/12/2026",
    "12/25/2026",
    "2026/12/25",
    "2027.01.05",
    "2026-12-32",
    "TBD",
  ]) {
    const f = setup();
    const head = await f.staff("head", ["Sales Head"]);
    const sales = await f.staff("sales", ["Sales"]);
    await f.enquiry({ travelStartDate: "2026-12-30" });
    await f.enquiry({ travelStartDate });
    const result = await head.dueSoon();
    expect({ dates: dates(result), travelStartDate }).toEqual({
      dates: ["query 2026-12-30"],
      travelStartDate,
    });
    expect(result).toMatchObject({ complete: false, gaps: ["unreadableDate"] });
    expect(await sales.dueSoon()).toMatchObject({ complete: true, gaps: [], rows: [] });
  }
});

test("an unreadable date is reported even when five nearer rows fill the list", async () => {
  const f = setup();
  const operations = await f.staff("ticketing", ["Head of Ticketing"]);
  for (const day of ["22", "23", "24", "25", "26", "27"]) {
    await f.job({ travelStartDate: `2026-12-${day}` });
  }
  await f.job({ travelStartDate: "22 Dec 2026" });
  const result = await operations.dueSoon();
  expect(result.rows).toHaveLength(5);
  expect(result).toMatchObject({ complete: false, gaps: ["unreadableDate"] });
});

test("reaching the scan limit before the reader's own work says the list is incomplete", async () => {
  const f = setup();
  const sales = await f.staff("sales", ["Sales"]);
  const seedOthers = (count: number) =>
    f.t.run(async (ctx) => {
      for (let index = 0; index < count; index += 1) {
        await ctx.db.insert("queries", {
          clientName: "Someone else",
          contractingStatus: "Query Received",
          createdAt: NOW,
          createdBy: "auth-someone",
          paxCount: 2,
          queryCode: `Q-other-${index}`,
          queryType: "MICE",
          salesStatus: "Proposal in discussion",
          travelStartDate: "2026-12-22",
          travelType: "Domestic Travel",
          updatedAt: NOW,
        });
      }
    });
  await seedOthers(399);
  await f.enquiry({ salesOwnerId: `${ISSUER}|auth-sales`, travelStartDate: "2026-12-23" });
  const reached = await sales.dueSoon();
  expect(dates(reached)).toEqual(["query 2026-12-23"]);
  expect(reached.complete).toBe(true);

  await seedOthers(1);
  expect(await sales.dueSoon()).toMatchObject({
    complete: false,
    gaps: ["scanLimit"],
    moreExist: false,
    rows: [],
  });
});
