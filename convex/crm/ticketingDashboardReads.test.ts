import { describe, expect, test } from "bun:test";
import { fromAny } from "@total-typescript/shoehorn";
import type { RuntimeObject, RuntimeValue } from "../lib/runtimeValues";
import { METRIC_VERSION } from "./metricAggregates";
import { dashboard } from "./ticketing";
import { collectTicketingDashboardRows } from "./ticketingDashboardReads";

const REFERENCE_NOW = Date.parse("2026-08-07T12:00:00.000Z");

interface TicketingRangeBuilder {
  eq: (field: string, value: RuntimeValue) => TicketingRangeBuilder;
  gt: (field: string, value: RuntimeValue) => TicketingRangeBuilder;
  gte: (field: string, value: number | string) => TicketingRangeBuilder;
  lt: (field: string, value: RuntimeValue) => TicketingRangeBuilder;
  lte: (field: string, value: number | string) => TicketingRangeBuilder;
}

interface TicketingQueryBuilder {
  collect: () => never;
  first: () => Promise<RuntimeObject | null>;
  order: (direction: "asc" | "desc") => TicketingQueryBuilder;
  take: (limit: number) => Promise<RuntimeObject[]>;
  unique: () => Promise<RuntimeObject | null>;
  withIndex: (
    name: string,
    configure?: (query: TicketingRangeBuilder) => void
  ) => TicketingQueryBuilder;
}

function queryBuilder(rows: RuntimeObject[], counters: Record<string, number>, table: string) {
  let current = [...rows];
  const builder: TicketingQueryBuilder = {
    collect: () => {
      throw new Error(`Unbounded collect is forbidden for ${table}`);
    },
    first: async () => current[0] ?? null,
    order: (direction: "asc" | "desc") => {
      current.sort((left, right) =>
        direction === "desc"
          ? Number(right.createdAt ?? right._creationTime ?? 0) -
            Number(left.createdAt ?? left._creationTime ?? 0)
          : Number(left.createdAt ?? left._creationTime ?? 0) -
            Number(right.createdAt ?? right._creationTime ?? 0)
      );
      return builder;
    },
    take: (limit: number) => {
      counters[`${table}.take`] = (counters[`${table}.take`] ?? 0) + 1;
      return Promise.resolve(current.slice(0, limit));
    },
    unique: async () => current[0] ?? null,
    withIndex: (_name: string, configure?: (q: TicketingRangeBuilder) => void) => {
      const predicates: Array<(row: RuntimeObject) => boolean> = [];
      const q: TicketingRangeBuilder = {
        eq(field: string, value: RuntimeValue) {
          predicates.push((row) => row[field] === value);
          return q;
        },
        gt(field: string, value: RuntimeValue) {
          predicates.push((row) => String(row[field] ?? "") > String(value ?? ""));
          return q;
        },
        gte(field: string, value: number | string) {
          predicates.push((row) => Number(row[field]) >= Number(value));
          return q;
        },
        lt(field: string, value: RuntimeValue) {
          predicates.push((row) => String(row[field] ?? "") < String(value ?? ""));
          return q;
        },
        lte(field: string, value: number | string) {
          predicates.push((row) => Number(row[field]) <= Number(value));
          return q;
        },
      };
      configure?.(q);
      current = current.filter((row) => predicates.every((predicate) => predicate(row)));
      return builder;
    },
  };
  return builder;
}

describe("Ticketing dashboard read model", () => {
  test("Bounds Ticket and PNR source reads without pagination or lifetime collection", async () => {
    const rowsByTable = {
      pnrs: Array.from({ length: 150 }, (_, index) => ({
        createdAt: REFERENCE_NOW - index,
        id: `pnr-${index}`,
      })),
      tickets: Array.from({ length: 2001 }, (_, index) => ({
        createdAt: REFERENCE_NOW - index,
        id: `ticket-${index}`,
      })),
    };
    const counters: Record<string, number> = {};
    const ctx = {
      db: {
        query: (table: keyof typeof rowsByTable) =>
          queryBuilder(rowsByTable[table], counters, table),
      },
    };

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const result = await collectTicketingDashboardRows(fromAny<never, unknown>(ctx), {
      sinceMs: REFERENCE_NOW - 10_000,
      untilMs: REFERENCE_NOW,
    });

    expect(result.tickets).toHaveLength(120);
    expect(result.pnrs).toHaveLength(120);
    expect(result.truncated).toBe(true);
    expect(counters).toEqual({ "pnrs.take": 1, "tickets.take": 1 });
  });

  test("Takes the stored total of the Job Cards whose ticketing a person owns, and looks each of them up once", async () => {
    const tables = {
      crmMetricBuckets: [
        {
          _id: "bucket_all",
          periodKey: "2026-08",
          periodType: "month",
          scope: "all",
          updatedAt: REFERENCE_NOW,
          values: {
            "pnrs.count": 41,
            "pnrs.issuedSeats": 88,
            "pnrs.totalSeats": 100,
            "tickets.attention": 3,
            "tickets.issued": 99,
            "tickets.pending": 7,
            "tickets.status.Cancelled": 2,
            "tickets.status.Refunded": 1,
            "tickets.type.FIT Ticket": 60,
            "tickets.type.Group Ticket": 40,
          },
        },
        {
          _id: "bucket_owner",
          periodKey: "2026-08",
          periodType: "month",
          scope: "ticketing:staff_ticketing",
          updatedAt: REFERENCE_NOW,
          values: {
            "pnrs.count": 1,
            "pnrs.issuedSeats": 1,
            "pnrs.totalSeats": 2,
            "tickets.issued": 1,
            "tickets.pending": 1,
            "tickets.type.FIT Ticket": 1,
            "tickets.type.Group Ticket": 1,
          },
        },
      ],
      crmMetricPublications: [
        {
          _id: "publication",
          generation: 1,
          key: "global",
          metricVersion: METRIC_VERSION,
          publishedAt: REFERENCE_NOW,
        },
      ],
      jobCards: [
        {
          _id: "job_visible",
          clientName: "Visible Client",
          jobCode: "JC-0001-TK",
          ticketingOwnerId: "staff_ticketing",
        },
        {
          _id: "job_hidden",
          clientName: "Hidden Client",
          jobCode: "JC-0002-XX",
          ticketingOwnerId: "staff_other",
        },
      ],
      pnrs: [
        {
          _id: "pnr_visible",
          createdAt: REFERENCE_NOW - 3000,
          issuedSeats: 1,
          jobCardId: "job_visible",
          pnrCode: "VISIBLE",
          totalSeats: 2,
          updatedAt: REFERENCE_NOW,
        },
      ],
      staffUsers: [
        {
          _id: "staff_admin",
          active: true,
          authUserId: "auth_admin",
          email: "admin@example.com",
          name: "Admin",
          roles: ["Admin"],
        },
        {
          _id: "staff_ticketing",
          active: true,
          authUserId: "auth_ticketing",
          email: "ticketing@example.com",
          name: "Ticketing",
          roles: ["Ticketing"],
        },
      ],
      tickets: [
        {
          _id: "ticket_visible_issued",
          createdAt: REFERENCE_NOW - 1000,
          jobCardId: "job_visible",
          paymentType: "Company Paid",
          pnrId: "pnr_visible",
          ticketStatus: "Issued",
          ticketType: "FIT Ticket",
          updatedAt: REFERENCE_NOW,
        },
        {
          _id: "ticket_visible_pending",
          createdAt: REFERENCE_NOW - 2000,
          jobCardId: "job_visible",
          paymentType: "Company Paid",
          ticketStatus: "Pending Issue",
          ticketType: "Group Ticket",
          updatedAt: REFERENCE_NOW,
        },
        {
          _id: "ticket_hidden",
          createdAt: REFERENCE_NOW - 2500,
          jobCardId: "job_hidden",
          paymentType: "Company Paid",
          ticketStatus: "Issued",
          ticketType: "FIT Ticket",
          updatedAt: REFERENCE_NOW,
        },
      ],
    } satisfies Record<string, any[]>;
    const counters: Record<string, number> = {};
    let subject = "auth_admin";
    const find = (id: string) =>
      Object.values(tables)
        .flat()
        .find((row) => row._id === id) ?? null;
    const ctx = {
      auth: {
        getUserIdentity: () => {
          const staff = tables.staffUsers.find((row) => row.authUserId === subject);
          return Promise.resolve({ email: staff.email, name: staff.name, subject });
        },
      },
      db: {
        get: (_table: string, id: string) => {
          counters[`get:${id}`] = (counters[`get:${id}`] ?? 0) + 1;
          return Promise.resolve(find(id));
        },
        query: (table: string) => queryBuilder(tables[table] ?? [], counters, table),
      },
    };

    // SAFETY: This test controls the asserted value at the framework boundary below.
    const adminResult = await fromAny<any, unknown>(dashboard)._handler(ctx, {
      referenceNow: REFERENCE_NOW,
    });
    expect(adminResult.aggregateCoverage).toMatchObject({ complete: true, scope: "all" });
    expect(adminResult.issued).toBe(99);
    expect(adminResult.totalSeats).toBe(100);
    expect(adminResult.preview.map((row: any) => row.id)).toEqual([
      "ticket_visible_issued",
      "ticket_visible_pending",
      "ticket_hidden",
    ]);
    expect(counters["get:job_visible"]).toBe(1);
    expect(counters["get:job_hidden"]).toBe(1);

    subject = "auth_ticketing";
    // SAFETY: This test controls the asserted value at the framework boundary below.
    const ownerResult = await fromAny<any, unknown>(dashboard)._handler(ctx, {
      referenceNow: REFERENCE_NOW,
    });
    expect(ownerResult.aggregateCoverage).toMatchObject({
      complete: true,
      scope: "own",
    });
    expect(ownerResult.issued).toBe(1);
    expect(ownerResult.pending).toBe(1);
    expect(ownerResult.preview.map((row: any) => row.id)).toEqual([
      "ticket_visible_issued",
      "ticket_visible_pending",
    ]);
    expect(ownerResult.workCoverage).toMatchObject({
      distinctJobCount: 2,
      pnrRowsRead: 1,
      ticketRowsRead: 3,
      truncated: false,
    });
  });
});
