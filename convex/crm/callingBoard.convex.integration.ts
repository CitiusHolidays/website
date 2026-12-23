import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import { api } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import schema from "../schema";
import { modules } from "../test.setup";
import { PERMISSIONS } from "./lib";
import { ROLE_PERMISSIONS } from "./lib/rolePolicy";

// Synthetic data only.
const ISSUER = "https://calling-board.test";
const NOW = 1000;

const GUEST = {
  callingStatus: "Pending",
  createdBy: "synthetic-ops",
  foodPreference: "Veg",
  guestType: "Employee",
  paymentType: "Company Paid",
  roomType: "Twin",
  ticketStatus: "Pending Issue",
  visaRequired: false,
  visaStatus: "Not Required",
} as const;

type StaffFields = Partial<Doc<"staffUsers">>;

function setup() {
  const t = convexTest({ modules, schema, transactionLimits: true });
  let clock = NOW;
  const staff = async (name: string, roles: Doc<"staffUsers">["roles"], fields?: StaffFields) => {
    const authUserId = `${ISSUER}|${name}`;
    const staffId = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId,
        createdAt: NOW,
        email: `${name}@example.invalid`,
        emailNormalized: `${name}@example.invalid`,
        name,
        roles,
        updatedAt: NOW,
        ...fields,
      })
    );
    const actor = t.withIdentity({ issuer: ISSUER, subject: name, tokenIdentifier: authUserId });
    return { actor, staffId };
  };
  const jobCard = (jobCode: string, assignedTourManagerStaffIds: Id<"staffUsers">[] = []) =>
    t.run((ctx) =>
      ctx.db.insert("jobCards", {
        assignedTourManagerStaffIds,
        clientName: "Synthetic group",
        confirmedPax: 10,
        createdAt: NOW,
        createdBy: "someone-else",
        jobCode,
        queryType: "MICE",
        status: "Open",
        updatedAt: NOW,
      })
    );
  const batch = (jobCardId: Id<"jobCards">, batchCode: string) =>
    t.run((ctx) =>
      ctx.db.insert("travelBatches", {
        batchCode,
        batchReference: `Series ${batchCode}`,
        confirmedPax: 1,
        createdAt: NOW,
        createdBy: "synthetic-ops",
        jobCardId,
        status: "Open",
        travelEndDate: "2026-11-15",
        travelStartDate: "2026-11-10",
        updatedAt: NOW,
      })
    );
  const assign = (fields: Partial<Doc<"tourManagerAssignments">>) =>
    t.run((ctx) =>
      ctx.db.insert("tourManagerAssignments", {
        callingStatus: "Pending",
        createdAt: NOW,
        createdBy: "synthetic-ops",
        name: "Synthetic Tour Manager",
        status: "Assigned",
        updatedAt: NOW,
        ...fields,
      })
    );
  /** Each traveller is newer than the one before. */
  const travellers = (
    jobCardId: Id<"jobCards">,
    names: string[],
    fields: Partial<Doc<"travellers">> = {}
  ) =>
    t.run(async (ctx) => {
      for (const fullName of names) {
        clock += 1;
        await ctx.db.insert("travellers", {
          ...GUEST,
          createdAt: clock,
          fullName,
          jobCardId,
          updatedAt: clock,
          ...fields,
        });
      }
    });
  return { assign, batch, jobCard, staff, t, travellers };
}

type Actor = Awaited<ReturnType<ReturnType<typeof setup>["staff"]>>["actor"];

const board = (actor: Actor, assignmentIds: string[], rowLimit = 100) =>
  actor.query(api.crm.callingBoard.forTourManagers, { assignmentIds, rowLimit });

const shownNames = (result: Awaited<ReturnType<typeof board>>) =>
  result.rows.map((row) => row.fullName);

const numbered = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}-${String(index + 1).padStart(4, "0")}`);

describe("calling board travellers", () => {
  test("counts the whole group past one page, whatever newer travellers exist elsewhere", async () => {
    const f = setup();
    const [ops, job, other] = await Promise.all([
      f.staff("ops", ["Operations Head"]),
      f.jobCard("JC-1"),
      f.jobCard("JC-OTHER"),
    ]);
    const [assignment] = await Promise.all([
      f.assign({ jobCardId: job }),
      f.travellers(job, numbered("GUEST", 130)),
      f.travellers(other, numbered("STRANGER", 160)),
    ]);

    const first = await board(ops.actor, [assignment]);
    expect(first.totals).toEqual({ docsPending: 130, onboarded: 0, total: 130 });
    expect(first.complete).toBe(true);
    expect(shownNames(first)).toEqual(numbered("GUEST", 130).reverse().slice(0, 100));
    expect(new Set(first.rows.map((row) => row.jobCode))).toEqual(new Set(["JC-1"]));

    const more = await board(ops.actor, [assignment], 200);
    expect(more.rows).toHaveLength(130);
    expect(more.totals).toEqual(first.totals);
  });

  test("keeps today's meaning of Onboarded and Docs Pending", async () => {
    const f = setup();
    const [ops, job] = await Promise.all([f.staff("ops", ["Operations Head"]), f.jobCard("JC-1")]);
    const [assignment] = await Promise.all([
      f.assign({ jobCardId: job }),
      f.travellers(job, ["Ready"], { ticketStatus: "Issued", travelHub: "Mumbai" }),
      f.travellers(job, ["Visa approved"], {
        ticketStatus: "Issued",
        travelHub: "Kolkata",
        visaStatus: "Approved",
      }),
      f.travellers(job, ["Visa open"], { ticketStatus: "Issued", visaStatus: "Submitted" }),
      f.travellers(job, ["Ticket open"], { travelHub: "" }),
      f.travellers(job, ["Cancelled"], { cancellation: true }),
    ]);

    expect((await board(ops.actor, [assignment])).totals).toEqual({
      docsPending: 3,
      onboarded: 2,
      total: 5,
    });
  });

  test("a batch assignment brings its batch; a whole Job Card wins and nobody counts twice", async () => {
    const f = setup();
    const [ops, job] = await Promise.all([f.staff("ops", ["Operations Head"]), f.jobCard("JC-1")]);
    const [batchA, batchB] = await Promise.all([f.batch(job, "A"), f.batch(job, "B")]);
    const [forA, alsoForA, whole, available] = await Promise.all([
      f.assign({ jobCardId: job, travelBatchId: batchA }),
      f.assign({ jobCardId: job, travelBatchId: batchA }),
      f.assign({ jobCardId: job }),
      f.assign({ status: "Available" }),
      f.travellers(job, ["In A"], { travelBatchCode: "A", travelBatchId: batchA }),
      f.travellers(job, ["In B"], { travelBatchCode: "B", travelBatchId: batchB }),
      f.travellers(job, ["No batch"]),
    ]);

    const justA = await board(ops.actor, [forA, alsoForA, forA, available]);
    expect(shownNames(justA)).toEqual(["In A"]);
    expect(justA.rows[0]).toMatchObject({ travelBatchCode: "A", travelBatchId: batchA });

    const everyone = await board(ops.actor, [forA, whole, alsoForA]);
    expect(shownNames(everyone).sort()).toEqual(["In A", "In B", "No batch"]);
    expect(everyone.totals.total).toBe(3);

    expect(await board(ops.actor, [available])).toEqual({
      complete: true,
      rows: [],
      totals: { docsPending: 0, onboarded: 0, total: 0 },
    });
  });

  test("a Tour Manager sees only their own group, even through someone else's assignment", async () => {
    const f = setup();
    const [asha, vikram] = await Promise.all([
      f.staff("asha", ["Tour Manager"]),
      f.staff("vikram", ["Tour Manager"]),
    ]);
    const [job, hidden] = await Promise.all([
      f.jobCard("JC-1", [asha.staffId, vikram.staffId]),
      f.jobCard("JC-HIDDEN", [vikram.staffId]),
    ]);
    const [batchA, batchB] = await Promise.all([f.batch(job, "A"), f.batch(job, "B")]);
    const [forAsha, forVikram, nameOnlyWhole, elsewhere] = await Promise.all([
      f.assign({ jobCardId: job, staffId: asha.staffId, travelBatchId: batchA }),
      f.assign({ jobCardId: job, staffId: vikram.staffId, travelBatchId: batchB }),
      f.assign({ jobCardId: job }),
      f.assign({ jobCardId: hidden, staffId: vikram.staffId }),
      f.travellers(job, ["In A"], { travelBatchId: batchA }),
      f.travellers(job, ["In B"], { travelBatchId: batchB }),
      f.travellers(job, ["No batch"]),
      f.travellers(hidden, ["Hidden"]),
    ]);

    const all = [forAsha, forVikram, nameOnlyWhole, elsewhere];
    expect(shownNames(await board(asha.actor, all))).toEqual(["In A"]);
    expect((await board(asha.actor, all)).totals.total).toBe(1);
    expect(shownNames(await board(asha.actor, [forVikram, elsewhere]))).toEqual([]);
    expect(shownNames(await board(vikram.actor, all))).toEqual(["In B", "Hidden"]);
  });

  test("refuses an external tour manager login and roles without Tour Manager access", async () => {
    const f = setup();
    const profileId = await f.t.run((ctx) =>
      ctx.db.insert("externalTourManagerProfiles", {
        active: true,
        createdAt: NOW,
        createdBy: "ops",
        destinations: [],
        email: "external@example.invalid",
        emailNormalized: "external@example.invalid",
        experienceSummary: "",
        experienceYears: null,
        name: "external",
        phone: "",
        phoneNormalized: "",
        reportedPastTours: null,
        reportedPastToursNote: "",
        reportedPastToursSource: "staff_recorded",
        updatedAt: NOW,
        updatedBy: "ops",
      })
    );
    const [external, sales, job] = await Promise.all([
      f.staff("external", ["Tour Manager"], { externalTourManagerProfileId: profileId }),
      f.staff("sales", ["Sales"]),
      f.jobCard("JC-1"),
    ]);
    const assignment = await f.assign({ jobCardId: job, staffId: external.staffId });

    await expect(board(external.actor, [assignment])).rejects.toThrow("FORBIDDEN");
    await expect(board(sales.actor, [assignment])).rejects.toThrow("FORBIDDEN");
    await expect(
      f.t.query(api.crm.callingBoard.forTourManagers, { assignmentIds: [], rowLimit: 100 })
    ).rejects.toThrow("FORBIDDEN");
  });

  test("every role that opens the Tour Managers page may also read travellers", () => {
    for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
      const granted = new Set<string>(permissions);
      if (granted.has(PERMISSIONS.VIEW_TOUR_MANAGERS)) {
        expect([role, granted.has(PERMISSIONS.VIEW_TRAVELLERS)]).toEqual([role, true]);
      }
    }
  });

  test("stops at 2,000 travellers across groups and says the figures are not complete", async () => {
    const f = setup();
    const [ops, big, small] = await Promise.all([
      f.staff("ops", ["Operations Head"]),
      f.jobCard("JC-BIG"),
      f.jobCard("JC-SMALL"),
    ]);
    const [assignments] = await Promise.all([
      Promise.all([f.assign({ jobCardId: big }), f.assign({ jobCardId: small })]),
      f.travellers(big, numbered("BIG", 1990)),
      f.travellers(small, numbered("SMALL", 10)),
    ]);

    const exact = await board(ops.actor, assignments);
    expect([exact.totals.total, exact.complete]).toEqual([2000, true]);

    await f.travellers(small, ["ONE MORE"]);
    const cut = await board(ops.actor, assignments, 5000);
    expect([cut.totals.total, cut.complete]).toEqual([2000, false]);
    expect(cut.rows).toHaveLength(2000);

    const narrowed = await board(ops.actor, [assignments[1]]);
    expect([narrowed.totals.total, narrowed.complete]).toEqual([11, true]);
  });

  test("an assignment removed meanwhile is skipped; bad ids and oversized lists are refused", async () => {
    const f = setup();
    const [ops, job] = await Promise.all([f.staff("ops", ["Operations Head"]), f.jobCard("JC-1")]);
    const [kept, removed] = await Promise.all([
      f.assign({ jobCardId: job }),
      f.assign({ jobCardId: job }),
      f.travellers(job, ["Guest"]),
    ]);
    await f.t.run((ctx) => ctx.db.delete("tourManagerAssignments", removed));

    expect(shownNames(await board(ops.actor, [removed, kept]))).toEqual(["Guest"]);
    await expect(board(ops.actor, ["not-an-id"])).rejects.toThrow("Invalid Tour Manager id");
    await expect(
      board(
        ops.actor,
        Array.from({ length: 201 }, () => kept)
      )
    ).rejects.toThrow("at most 200");
  });
});
