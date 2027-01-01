import { ConvexError } from "convex/values";
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import type { SeenValues } from "./seenValues";

// Synthetic data only. A refused save tells what the record holds now, so it must never tell more
// than the person's own lists do.
const NOW = Date.parse("2026-12-22T06:00:00Z");
const ISSUER = "https://seen-scope.test";
type Role = Doc<"staffUsers">["roles"][number];
const testDb = () => convexTest({ modules, schema, transactionLimits: true });
type TestDb = ReturnType<typeof testDb>;

async function person(t: TestDb, name: string, roles: Role[]) {
  const email = `${name}@example.invalid`;
  const tokenIdentifier = `${ISSUER}|${name}`;
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: tokenIdentifier,
      createdAt: NOW,
      legacyAuthUserId: name,
      status: "linked",
      updatedAt: NOW,
    });
    return await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: tokenIdentifier,
      createdAt: NOW,
      email,
      emailNormalized: email,
      name,
      roles,
      updatedAt: NOW,
    });
  });
  return { actor: t.withIdentity({ email, issuer: ISSUER, subject: name, tokenIdentifier }), id };
}
type Actor = Awaited<ReturnType<typeof person>>["actor"];

const addJob = (t: TestDb, fields: Partial<Doc<"jobCards">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("jobCards", {
      clientName: "Acme",
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "someone",
      jobCode: "JC-1",
      queryType: "MICE",
      status: "Open",
      updatedAt: NOW,
      ...fields,
    })
  );

const addQuery = (t: TestDb, queryCode: string, fields: Partial<Doc<"queries">> = {}) =>
  t.run((ctx) =>
    ctx.db.insert("queries", {
      clientName: "Acme",
      contractingStatus: "Query Received",
      createdAt: NOW,
      createdBy: "someone",
      paxCount: 2,
      queryCode,
      queryType: "MICE",
      salesStatus: "Proposal in discussion",
      travelType: "Domestic Travel",
      updatedAt: NOW,
      ...fields,
    })
  );

/** One Job Card in two groups; the tour manager, also in Operations and Ticketing, leads group A. */
async function twoGroups() {
  const t = testDb();
  const [admin, guide] = await Promise.all([
    person(t, "admin", ["Admin"]),
    person(t, "guide", ["Tour Manager", "Operations", "Ticketing"]),
  ]);
  const jobCardId = await addJob(t, {
    assignedTourManagerStaffIds: [guide.id],
    legacyTourManagerNames: [],
  });
  const group = (code: string) =>
    t.run(async (ctx) => {
      const travelBatchId = await ctx.db.insert("travelBatches", {
        batchCode: code,
        batchReference: `JC-1 / ${code}`,
        confirmedPax: 1,
        createdAt: NOW,
        createdBy: "someone",
        jobCardId,
        status: "Open",
        updatedAt: NOW,
      });
      const travellerId = await ctx.db.insert("travellers", {
        callingStatus: "Pending",
        contactNo: "+910000000001",
        createdAt: NOW,
        createdBy: "someone",
        email: `${code}@example.invalid`,
        foodPreference: "Veg",
        fullName: `Traveller ${code}`,
        guestType: "Employee",
        jobCardId,
        paymentType: "Company Paid",
        roomType: "Twin",
        specialRequests: "Wheelchair",
        ticketStatus: "Pending Issue",
        travelBatchId,
        updatedAt: NOW,
        visaRequired: true,
        visaStatus: "Not Started",
      });
      const visaRecordId = await ctx.db.insert("visaRecords", {
        createdAt: NOW,
        jobCardId,
        notes: "Refused in 2019",
        status: "Not Started",
        travellerId,
        updatedAt: NOW,
        updatedBy: "someone",
      });
      const ticketId = await ctx.db.insert("tickets", {
        createdAt: NOW,
        createdBy: "someone",
        jobCardId,
        paymentType: "Company Paid",
        ticketNumber: "098-1",
        ticketStatus: "Pending Issue",
        travellerId,
        updatedAt: NOW,
      });
      const seatAllocationId = await ctx.db.insert("seatAllocations", {
        createdAt: NOW,
        createdBy: "someone",
        jobCardId,
        notes: "Near the exit",
        seatNumber: "12A",
        status: "Held",
        travellerId,
        updatedAt: NOW,
      });
      return { seatAllocationId, ticketId, travelBatchId, travellerId, visaRecordId };
    });
  const [groupA, groupB] = await Promise.all([group("A"), group("B")]);
  await t.run((ctx) =>
    ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "someone",
      jobCardId,
      name: "guide",
      staffId: guide.id,
      status: "Assigned",
      travelBatchId: groupA.travelBatchId,
      updatedAt: NOW,
    })
  );
  return { admin: admin.actor, groupA, groupB, guide: guide.actor, jobCardId, t };
}
type Group = Awaited<ReturnType<typeof twoGroups>>["groupA"];

/** Everything a refused save hands back, as an answer or as an error. */
async function refusal(
  save: Promise<object>
): Promise<string | { message: string; now: SeenValues }> {
  const error = await save.catch((cause: Error) => cause);
  if ("changedMeanwhile" in error) {
    // SAFETY: the command's return validator has checked the clash.
    return error.changedMeanwhile as { message: string; now: SeenValues };
  }
  if (!(error instanceof ConvexError)) {
    throw new Error(`Expected a refusal, got ${String(error)}`);
  }
  return error.data;
}

/** One guarded field of each command: what is stored, and a save that names what was seen. */
const COMMANDS = [
  {
    name: "travellers.update",
    save: (actor: Actor, { travellerId }: Group, specialRequests: string, seen?: string) =>
      actor.mutation(api.crm.travellers.update, {
        answersClash: true,
        seen: seen === undefined ? undefined : { specialRequests: seen },
        specialRequests,
        travellerId,
      }),
    stored: "Wheelchair",
    value: async (t: TestDb, { travellerId }: Group) =>
      (await t.run((ctx) => ctx.db.get("travellers", travellerId)))?.specialRequests,
  },
  {
    name: "visa.updateRecord",
    save: (actor: Actor, { visaRecordId }: Group, notes: string, seen?: string) =>
      actor.mutation(api.crm.visa.updateRecord, {
        answersClash: true,
        notes,
        seen: seen === undefined ? undefined : { notes: seen },
        visaRecordId,
      }),
    stored: "Refused in 2019",
    value: async (t: TestDb, { visaRecordId }: Group) =>
      (await t.run((ctx) => ctx.db.get("visaRecords", visaRecordId)))?.notes,
  },
  {
    name: "ticketing.updateTicket",
    save: (actor: Actor, { ticketId }: Group, ticketNumber: string, seen?: string) =>
      actor.mutation(api.crm.ticketing.updateTicket, {
        answersClash: true,
        seen: seen === undefined ? undefined : { ticketNumber: seen },
        ticketId,
        ticketNumber,
      }),
    stored: "098-1",
    value: async (t: TestDb, { ticketId }: Group) =>
      (await t.run((ctx) => ctx.db.get("tickets", ticketId)))?.ticketNumber,
  },
  {
    name: "ticketing.updateSeatAllocation",
    save: (actor: Actor, { seatAllocationId }: Group, notes: string, seen?: string) =>
      actor.mutation(api.crm.ticketing.updateSeatAllocation, {
        answersClash: true,
        notes,
        seatAllocationId,
        seen: seen === undefined ? undefined : { notes: seen },
      }),
    stored: "Near the exit",
    value: async (t: TestDb, { seatAllocationId }: Group) =>
      (await t.run((ctx) => ctx.db.get("seatAllocations", seatAllocationId)))?.notes,
  },
];

describe.each(COMMANDS)("$name with `seen`", ({ save, stored, value }) => {
  test("another group: one plain refusal, whatever the save names", async () => {
    const { groupB, guide, t } = await twoGroups();
    const told = await Promise.all([
      refusal(save(guide, groupB, "Mine", stored)),
      refusal(save(guide, groupB, "Mine", "A guess")),
      // The value being saved is a guess too: it passes when it is what is stored.
      refusal(save(guide, groupB, stored, "A guess")),
    ]);
    expect(told).toEqual(["FORBIDDEN", "FORBIDDEN", "FORBIDDEN"]);
    expect(await value(t, groupB)).toBe(stored);
  });

  test("their own group and the office save, and are told what changed", async () => {
    const { admin, groupA, groupB, guide, t } = await twoGroups();
    await save(guide, groupA, "Mine", stored);
    expect(await value(t, groupA)).toBe("Mine");
    expect(await refusal(save(guide, groupA, "Again", stored))).toMatchObject({
      message: expect.stringContaining("is now Mine"),
    });
    await save(admin, groupB, "Office", stored);
    expect(await value(t, groupB)).toBe("Office");
    expect(await refusal(save(admin, groupB, "Again", stored))).toMatchObject({
      message: expect.stringContaining("is now Office"),
    });
  });

  test("without `seen` it is refused in another group and saved in their own", async () => {
    const { groupA, groupB, guide, t } = await twoGroups();
    expect(await refusal(save(guide, groupB, "Mine"))).toBe("FORBIDDEN");
    expect(await value(t, groupB)).toBe(stored);
    await save(guide, groupA, "Mine");
    expect(await value(t, groupA)).toBe("Mine");
  });
});

describe("A row without a traveller", () => {
  test("needs the whole Job Card, as in the lists", async () => {
    const { admin, groupA, guide, t } = await twoGroups();
    await t.run(async (ctx) => {
      await ctx.db.patch("tickets", groupA.ticketId, { travellerId: undefined });
      await ctx.db.patch("seatAllocations", groupA.seatAllocationId, { travellerId: undefined });
    });
    for (const { name, save, stored } of COMMANDS.slice(2)) {
      expect(await refusal(save(guide, groupA, "Mine", stored)), name).toBe("FORBIDDEN");
      await save(admin, groupA, "Office", stored);
    }
  });

  test("a tour manager of the whole Job Card can save it", async () => {
    const { groupB, guide, t } = await twoGroups();
    await t.run(async (ctx) => {
      const assignment = await ctx.db.query("tourManagerAssignments").first();
      if (assignment) {
        await ctx.db.patch("tourManagerAssignments", assignment._id, { travelBatchId: undefined });
      }
      await ctx.db.patch("tickets", groupB.ticketId, { travellerId: undefined });
    });
    await guide.mutation(api.crm.ticketing.updateTicket, {
      answersClash: true,
      seen: { ticketNumber: "098-1" },
      ticketId: groupB.ticketId,
      ticketNumber: "098-2",
    });
  });
});

describe("Links to records this person may not see", () => {
  test("a guardian in another group is not named, and not dropped", async () => {
    const { groupA, groupB, guide, t } = await twoGroups();
    const adult = (fullName: string) =>
      t.run(async (ctx) => {
        const copy = await ctx.db.get("travellers", groupA.travellerId);
        if (!copy) {
          throw new Error("No traveller to copy");
        }
        const { _creationTime, _id, ...fields } = copy;
        return await ctx.db.insert("travellers", { ...fields, fullName });
      });
    const near = await adult("Near Adult");
    await t.run((ctx) =>
      ctx.db.patch("travellers", groupA.travellerId, {
        firstGuardianTravellerId: groupB.travellerId,
        isMinor: true,
      })
    );
    const save = (guardianTravellerIds: string[], seen: string[]) =>
      guide.mutation(api.crm.travellers.update, {
        answersClash: true,
        guardianTravellerIds,
        seen: { guardianTravellerIds: seen },
        travellerId: groupA.travellerId,
      });
    const told = await refusal(save([near], [near]));
    expect(told).toMatchObject({ now: { guardianTravellerIds: [] } });
    expect(await refusal(save([near], [groupB.travellerId]))).toEqual(told);

    await save([near], []);
    const minor = await t.run((ctx) => ctx.db.get("travellers", groupA.travellerId));
    expect(new Set([minor?.firstGuardianTravellerId, minor?.secondGuardianTravellerId])).toEqual(
      new Set([near, groupB.travellerId])
    );
  });

  test("a proposal's hidden Query is not named, and changing the others keeps it", async () => {
    const t = testDb();
    const { actor, id } = await person(t, "contracting", ["Contracting"]);
    const mine = { contractingOwnerId: String(id) };
    const [first, second, hidden] = await Promise.all([
      addQuery(t, "Q-1", mine),
      addQuery(t, "Q-2", mine),
      addQuery(t, "Q-HIDDEN"),
    ]);
    const { id: proposalId } = await actor.mutation(api.crm.proposals.create, {
      queryIds: [first],
    });
    await t.run(async (ctx) => {
      const link = await ctx.db.query("proposalQueryLinks").first();
      if (link) {
        const { _creationTime, _id, ...fields } = link;
        await ctx.db.insert("proposalQueryLinks", { ...fields, queryId: hidden });
      }
    });
    const save = (queryIds: Id<"queries">[], seen: Id<"queries">[]) =>
      actor.mutation(api.crm.proposals.update, {
        answersClash: true,
        proposalId,
        queryIds,
        seen: { queryIds: seen },
      });
    const told = await refusal(save([second], [second, first]));
    expect(told).toMatchObject({ now: { queryIds: [first] } });
    expect(JSON.stringify(told)).not.toContain(hidden);

    await save([first, second], [first]);
    const links = await t.run((ctx) => ctx.db.query("proposalQueryLinks").collect());
    expect(new Set(links.map((link) => link.queryId))).toEqual(new Set([first, second, hidden]));
  });
});

describe("Records left out of this person's list", () => {
  test("an expense of a Job Card outside a Cement scope", async () => {
    const t = testDb();
    const { actor } = await person(t, "finance", ["Finance", "Operations Cement"]);
    const expense = async (jobCardId: Id<"jobCards">) =>
      await t.run((ctx) =>
        ctx.db.insert("expenseEntries", {
          amount: 700,
          approvalStatus: "Pending",
          cardAmount: 700,
          category: "Hotel",
          createdAt: NOW,
          createdBy: "someone",
          jobCardId,
          paidBy: "Asha",
          reimbursementStatus: "Not Submitted",
          updatedAt: NOW,
        })
      );
    const hidden = await expense(await addJob(t));
    const save = (expenseId: Id<"expenseEntries">, seen: number) =>
      actor.mutation(api.crm.finance.updateExpense, {
        answersClash: true,
        cardAmount: 10,
        expenseId,
        seen: { cardAmount: seen },
      });
    expect(await refusal(save(hidden, 700))).toBe("FORBIDDEN");
    expect(await refusal(save(hidden, 1))).toBe("FORBIDDEN");
    await actor.mutation(api.crm.finance.updateExpense, {
      answersClash: true,
      cardAmount: 10,
      expenseId: hidden,
    });

    const listed = await expense(
      await addJob(t, { operationsOwnerName: "finance", queryType: "Cement" })
    );
    await save(listed, 700);
  });

  test("a trip of someone who left", async () => {
    const t = testDb();
    const [hr, traveller] = await Promise.all([
      person(t, "hr", ["HR"]),
      person(t, "traveller", ["Sales"]),
    ]);
    const plan = { destination: "Bali", endDate: "2027-01-04", startDate: "2027-01-01" };
    const { id: travelId } = await traveller.actor.mutation(api.crm.staffTravel.create, plan);
    const save = (destination: string, seen: string) =>
      hr.actor.mutation(api.crm.staffTravel.update, {
        answersClash: true,
        ...plan,
        destination,
        seen: { destination: seen },
        travelId,
      });
    await save("Goa", "Bali");
    await t.run((ctx) => ctx.db.patch("staffUsers", traveller.id, { active: false }));
    expect(await refusal(save("Leh", "Goa"))).toBe("FORBIDDEN");
    expect(await refusal(save("Leh", "A guess"))).toBe("FORBIDDEN");
  });
});
