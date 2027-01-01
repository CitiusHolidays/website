import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { ALL_ROLES, type StaffRole } from "@convex/crm/lib/rolePolicy";
import { QUERY_TYPES } from "@convex/crm/queryValidators";
import schema from "@convex/schema";
import { modules } from "@convex/test.setup";
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { assigneeRoles } from "./assigneeRoles";

// Whom the assignment forms offer is whom the server takes, for every role. Synthetic data only.

const ISSUER = "https://assignees.test";
const NOW = 1000;
const filed = { createdAt: NOW, createdBy: `${ISSUER}|admin`, updatedAt: NOW };

async function office(queryType: (typeof QUERY_TYPES)[number]) {
  const t = convexTest({ modules, schema });
  rateLimiterTest.register(t, "rateLimiter");
  const seeded = await t.run(async (ctx) => {
    const hire = (name: string, role: StaffRole, authUserId?: string) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email: "",
        emailNormalized: "",
        name,
        roles: [role],
        updatedAt: NOW,
      });
    await hire("Synthetic Admin", "Admin", `${ISSUER}|admin`);
    const people = await Promise.all(
      ALL_ROLES.map(async (role) => ({ role, staffId: await hire(`Synthetic ${role}`, role) }))
    );
    const queryId = await ctx.db.insert("queries", {
      ...filed,
      clientName: "Synthetic client",
      contractingStatus: "Order Confirmed",
      paxCount: 1,
      queryCode: "Q-1",
      queryType,
      salesStatus: "Order Confirmed",
      travelType: "Domestic Travel",
    });
    const jobCardId = await ctx.db.insert("jobCards", {
      ...filed,
      clientName: "Synthetic client",
      confirmedPax: 1,
      jobCode: "JC-1",
      queryId,
      status: "Open",
    });
    return { jobCardId, people, queryId };
  });
  const admin = t.withIdentity({
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  return { ...seeded, admin };
}

type Office = Awaited<ReturnType<typeof office>>;
type Assign = (office: Office, staffId: Id<"staffUsers">) => Promise<{ id: string }>;

const ASSIGNMENTS: [modal: string, people: keyof ReturnType<typeof assigneeRoles>, Assign][] = [
  [
    "assignContracting",
    "contracting",
    ({ admin, queryId }, staffId) =>
      admin.mutation(api.crm.queries.assignContracting, { queryId, staffId }),
  ],
  [
    "assignQueryTeams",
    "contracting",
    ({ admin, queryId }, contractingStaffId) =>
      admin.mutation(api.crm.queries.assignQueryTeams, { contractingStaffId, queryId }),
  ],
  [
    "assignQueryTeams",
    "ticketing",
    ({ admin, queryId }, ticketingStaffId) =>
      admin.mutation(api.crm.queries.assignQueryTeams, { queryId, ticketingStaffId }),
  ],
  [
    "assignQueryTicketing",
    "ticketing",
    ({ admin, queryId }, staffId) =>
      admin.mutation(api.crm.queries.assignQueryTicketing, { queryId, staffId }),
  ],
  [
    "assignJobCardCreator",
    "accounts",
    ({ admin, queryId }, staffId) =>
      admin.mutation(api.crm.queries.assignJobCardCreator, { queryId, staffId }),
  ],
  [
    "assignContractingOwner",
    "contracting",
    ({ admin, jobCardId }, staffId) =>
      admin.mutation(api.crm.jobCards.assignContractingOwner, { jobCardId, staffId }),
  ],
  [
    "assignOperationsOwner",
    "operations",
    ({ admin, jobCardId }, staffId) =>
      admin.mutation(api.crm.jobCards.assignOperationsOwner, { jobCardId, staffId }),
  ],
  [
    "assignTicketingOwner",
    "ticketing",
    ({ admin, jobCardId }, staffId) =>
      admin.mutation(api.crm.ticketing.assignTicketingOwner, { jobCardId, staffId }),
  ],
];

test.each(QUERY_TYPES)(
  "of a %s order, each form offers exactly whom its save takes",
  async (type) => {
    const seeded = await office(type);
    for (const [modal, people, assign] of ASSIGNMENTS) {
      const taken: string[] = [];
      for (const { role, staffId } of seeded.people) {
        // biome-ignore lint/performance/noAwaitInLoops: one person is assigned after another.
        const answer = await assign(seeded, staffId).then(
          () => "",
          (refusal: Error) => refusal.message
        );
        if (answer) {
          expect(answer, `${modal} ${role}`).toContain("Selected staff member is not");
        } else {
          taken.push(role);
        }
      }
      expect(new Set<string>(assigneeRoles(modal)[people]), `${modal} ${String(people)}`).toEqual(
        new Set(taken)
      );
    }
  }
);
