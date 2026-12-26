// @vitest-environment node
import { fromPartial } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { addTraveller, NOW, outcome, type World, world } from "./groupWrites.fixture";
import type { PublicPassengerImportRow } from "./importRows";
import { commitPassengerImportAction } from "./passengerImportCommit";

// Synthetic data only. Edge cases of the write rule in `groupWrites`.

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", btoa("0".repeat(32)));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const NO = "FORBIDDEN";
const _roles = (w: World, next: Doc<"staffUsers">["roles"]) =>
  w.t.run((ctx) => ctx.db.patch("staffUsers", w.staffId, { roles: next }));
const batchId = (w: World, raw: string) =>
  w.t.run(async (ctx) => {
    const id = ctx.db.normalizeId("travelBatches", raw);
    const batch = id ? await ctx.db.get("travelBatches", id) : null;
    if (!batch) {
      throw new Error("no batch");
    }
    return batch._id;
  });
const alsoLead = async (w: World, raw: string) => {
  const travelBatchId = await batchId(w, raw);
  return await w.t.run((ctx) =>
    ctx.db.insert("tourManagerAssignments", {
      callingStatus: "Pending",
      createdAt: NOW,
      createdBy: "x",
      jobCardId: w.jobCardId,
      name: "oneGroup",
      staffId: w.staffId,
      status: "Assigned",
      travelBatchId,
      updatedAt: NOW,
    })
  );
};
const accessOf = async (w: World) => {
  const access = await w.actor.query(api.crm.staff.getMyPortalAccess, {});
  if (!access) {
    throw new Error("no access");
  }
  return access;
};
const row = (fullName: string, more: Partial<PublicPassengerImportRow> = {}) => ({
  foodPreference: "Veg" as const,
  fullName,
  guestType: "Client" as const,
  id: `id-${fullName}`,
  importKey: `key-${fullName}`,
  paymentType: "Company Paid" as const,
  roomType: "Twin" as const,
  sourceRowNumber: 2,
  sourceSheet: "Sheet1",
  visaRequired: false,
  ...more,
});
const importSheet = async (w: World, rows: ReturnType<typeof row>[]) => {
  // SAFETY: the import action uses only these two of its context.
  const ctx = fromPartial<ActionCtx>({
    runMutation: w.t.mutation,
    runQuery: w.t.query,
  });
  return await commitPassengerImportAction(ctx, await accessOf(w), {
    jobCardId: w.jobCardId,
    // SAFETY: synthetic rows in the public row shape.
    rows: rows.map((r, i) => ({ ...r, sourceRowNumber: i + 2 })) as never,
  });
};

describe("edge cases", () => {
  const edit = (w: World, travellerId: Id<"travellers">, more: { travelBatchId?: string } = {}) =>
    outcome(
      w.actor.mutation(api.crm.travellers.update, { specialRequests: "x", travellerId, ...more })
    );
  test("two groups: both, and moving between them, but not nobody's", async () => {
    const w = await world("oneGroup");
    await alsoLead(w, w.theirs.travelBatchId);
    expect(await edit(w, w.theirs.travellerId)).toBe("saved");
    expect(await edit(w, w.mine.travellerId, { travelBatchId: w.theirs.travelBatchId })).toBe(
      "saved"
    );
    expect(await edit(w, w.nobodys.travellerId)).toBe(NO);
  });
  test("an assignment that is not Assigned opens nothing", async () => {
    const w = await world("oneGroup");
    const second = await alsoLead(w, w.theirs.travelBatchId);
    for (const status of ["Inactive", "Available"] as const) {
      await w.t.run((ctx) => ctx.db.patch("tourManagerAssignments", second, { status }));
      expect(await edit(w, w.theirs.travellerId)).toBe(NO);
    }
  });
  test("rows left by a deleted traveller or group need the whole Job Card", async () => {
    for (const who of ["oneGroup", "owner"] as const) {
      const w = await world(who);
      const officeGap = "Patch on non-existent";
      const b = await batchId(w, w.theirs.travelBatchId);
      await w.t.run(async (ctx) => {
        await ctx.db.delete("travellers", w.mine.travellerId);
        await ctx.db.delete("travelBatches", b);
      });
      const want = who === "owner" ? "saved" : NO;
      const visa = await outcome(
        w.actor.mutation(api.crm.visa.remove, { visaRecordId: w.mine.visaRecordId })
      );
      expect(visa).toContain(who === "owner" ? officeGap : NO);
      expect(
        await outcome(w.actor.mutation(api.crm.ops.removeHotel, { hotelId: w.theirs.hotelId }))
      ).toBe(want);
      expect(await edit(w, w.theirs.travellerId)).toBe(want);
      expect(
        await outcome(w.actor.mutation(api.crm.ticketing.removePnr, { pnrId: w.mine.pnrId }))
      ).toBe(want);
    }
  });
  test("a trip without groups: its tour manager and its owner write everything", async () => {
    for (const who of ["wholeTrip", "owner"] as const) {
      const w = await world(who);
      await w.t.run(async (ctx) => {
        for (const b of await ctx.db.query("travelBatches").collect()) {
          await ctx.db.delete("travelBatches", b._id);
        }
        for (const p of await ctx.db.query("travellers").collect()) {
          await ctx.db.patch("travellers", p._id, { travelBatchId: undefined });
        }
      });
      expect(await edit(w, w.mine.travellerId)).toBe("saved");
      const r = await importSheet(w, [row("Brand New"), row("Traveller A")]);
      expect(r).toMatchObject({ created: 1, failed: 0, updated: 1 });
    }
  });
  test("office grants on a two-group trip", async () => {
    const grants = [
      (staffId: Id<"staffUsers">) => ({ collaboratorStaffIds: [staffId] }),
      (staffId: Id<"staffUsers">) => ({ contractingOwnerId: String(staffId) }),
      (staffId: Id<"staffUsers">) => ({ ticketingOwnerId: String(staffId) }),
      () => ({ createdBy: "https://group-writes.test|oneGroup" }),
    ];
    for (const grant of grants) {
      const w = await world("oneGroup");
      const fields = grant(w.staffId);
      await w.t.run((ctx) => ctx.db.patch("jobCards", w.jobCardId, fields));
      expect([fields, await edit(w, w.theirs.travellerId)]).toEqual([fields, "saved"]);
    }
  });
});

describe("single checks", () => {
  const sweep = async (w: World) =>
    await w.t.mutation(internal.crm.imports.resolveImportedGuardianLinks, {
      access: await accessOf(w),
      jobCardId: w.jobCardId,
    });
  const guardians = async (w: World) => {
    const minor = await w.t.run((ctx) => ctx.db.get("travellers", w.mine.travellerId));
    return [minor?.firstGuardianTravellerId, minor?.secondGuardianTravellerId];
  };
  const waiting = async (w: World, names: string[]) =>
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.mine.travellerId, {
        firstGuardianTravellerId: w.theirs.travellerId,
        guardianImportReferences: names.map((name) => ({ name })),
        isMinor: true,
      })
    );
  test("the sweep after an import keeps a guardian of another group", async () => {
    const w = await world("oneGroup");
    await waiting(w, ["Newcomer A"]);
    await sweep(w);
    expect(await guardians(w)).toEqual([w.mine.withoutVisaId, w.theirs.travellerId]);
  });
  test("two own guardians in the sheet do not push out a hidden one", async () => {
    const w = await world("oneGroup");
    await addTraveller(w.t, w.jobCardId, "Third A", {
      travelBatchId: await batchId(w, w.mine.travelBatchId),
    });
    await waiting(w, ["Newcomer A", "Third A"]);
    expect((await sweep(w)).linked).toBe(0);
    expect(await guardians(w)).toEqual([w.theirs.travellerId, undefined]);
  });
  test("a sheet cannot move an own traveller by the other group's reference", async () => {
    const w = await world("oneGroup");
    const result = await importSheet(w, [row("Traveller A", { travelBatchReference: "JC / B" })]);
    expect(result).toMatchObject({ failed: 1, updated: 0 });
    const after = await w.t.run((ctx) => ctx.db.get("travellers", w.mine.travellerId));
    expect(after?.travelBatchId).toBe(w.mine.travelBatchId);
  });
  test("a PNR with more rows than are checked is refused", async () => {
    const w = await world("oneGroup");
    await w.t.run(async (ctx) => {
      for (let index = 0; index < 501; index += 1) {
        await ctx.db.insert("seatAllocations", {
          createdAt: NOW,
          createdBy: "x",
          jobCardId: w.jobCardId,
          pnrId: w.mine.pnrId,
          seatNumber: `${index}`,
          status: "Held",
          travellerId: w.mine.travellerId,
          updatedAt: NOW,
        });
      }
    });
    expect(
      await outcome(
        w.actor.mutation(api.crm.ticketing.updatePnr, { pnrId: w.mine.pnrId, route: "X" })
      )
    ).toBe(NO);
  });
  test("a flight import names a group of another Job Card: the same word", async () => {
    const w = await world("oneGroup");
    expect(
      await outcome(
        w.actor.mutation(api.crm.imports.commitFlightImport, {
          groups: [
            {
              groupIndex: 0,
              id: "g",
              name: "F",
              segments: [],
              sourceSheet: "S",
              travelBatchId: w.elsewhere.travelBatchId,
            },
          ],
          jobCardId: w.jobCardId,
        })
      )
    ).toBe(NO);
  });
});
