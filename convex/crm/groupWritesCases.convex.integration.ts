// @vitest-environment node

import { fromAny, fromPartial } from "@total-typescript/shoehorn";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import type { Doc } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import { addTraveller, everything, NOW, outcome, type World, world } from "./groupWrites.fixture";
import type { PublicPassengerImportRow } from "./importRows";
import { everyValueOf } from "./importSavedValues";
import { commitPassengerImportAction } from "./passengerImportCommit";

// Synthetic data only. More cases of the write rule in `groupWrites`.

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
const roles = (w: World, next: Doc<"staffUsers">["roles"]) =>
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
const refusedAndSame = async (w: World, write: () => Promise<object>) => {
  const before = await everything(w);
  expect(await outcome(write())).not.toBe("saved");
  expect(await everything(w)).toEqual(before);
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
const importSheet = async (
  w: World,
  rows: ReturnType<typeof row>[],
  stopAfterSaves = Number.POSITIVE_INFINITY
) => {
  let saves = 0;
  const save = fromAny<(reference: never, args: never) => Promise<object | null>, unknown>(
    w.t.mutation
  );
  // SAFETY: the import action uses only these two of its context.
  const ctx = fromPartial<ActionCtx>({
    // SAFETY: hands on what the import sends, until the machine "stops".
    runMutation: fromAny<ActionCtx["runMutation"], unknown>(
      async (reference: never, args: never) => {
        saves += 1;
        if (saves > stopAfterSaves) {
          throw new Error("machine stopped");
        }
        return await save(reference, args);
      }
    ),
    runQuery: w.t.query,
  });
  return await commitPassengerImportAction(ctx, await accessOf(w), {
    jobCardId: w.jobCardId,
    // SAFETY: synthetic rows in the public row shape.
    rows: rows.map((r, i) => ({ ...r, sourceRowNumber: i + 2 })) as never,
  });
};

describe("records of the whole trip", () => {
  const link = (w: World) =>
    w.t.run((ctx) =>
      ctx.db.insert("travelerFeedbackRequests", {
        createdAt: NOW,
        createdBy: "someone else",
        expiresAt: NOW + 9e8,
        jobCardId: w.jobCardId,
        publicTripLabel: "Trip",
        responseCount: 0,
        tokenHash: "a".repeat(64),
      })
    );
  test("revoking a feedback link needs the whole trip", async () => {
    const w = await world("oneGroup");
    const requestId = await link(w);
    await outcome(w.actor.mutation(api.crm.travelerFeedback.revokeRequest, { requestId }));
    const after = await w.t.run((ctx) => ctx.db.get("travelerFeedbackRequests", requestId));
    expect(after?.revokedAt).toBeUndefined();
  });
  test("making a feedback link needs the whole trip", async () => {
    const w = await world("oneGroup");
    expect(
      await outcome(
        w.actor.mutation(internal.crm.travelerFeedback.issueRequest, {
          expiresInDays: 5,
          jobCardId: w.jobCardId,
          publicTripLabel: "Trip",
          tokenHash: "b".repeat(64),
        })
      )
    ).toBe(NO);
  });
  test("the app pilot's switch needs the whole trip", async () => {
    const w = await world("oneGroupHead");
    expect(
      await outcome(
        w.actor.mutation(api.crm.jobCards.setAppPilot, { enabled: false, jobCardId: w.jobCardId })
      )
    ).toBe(NO);
  });
  test("an invoice needs the whole trip", async () => {
    const w = await world("oneGroup");
    await roles(w, ["Tour Manager", "Accounts", "Sales Cement"]);
    expect(
      await outcome(
        w.actor.mutation(api.crm.finance.createInvoice, {
          expectedAmount: 5,
          invoiceNumber: "I-1",
          jobCardId: w.jobCardId,
        })
      )
    ).not.toBe("saved");
  });
  test("an empty PNR stays with who made it", async () => {
    const w = await world("oneGroup");
    await refusedAndSame(w, () =>
      w.actor.mutation(api.crm.ticketing.removePnr, { pnrId: w.emptyPnrId })
    );
  });
  test("an import adds its airline to the trip's vendors", async () => {
    const w = await world("oneGroup");
    await importSheet(w, [
      row("Traveller A", { ticketing: { domesticPnr: "PNRA", domesticVendor: "IndiGo" } }),
    ]);
    const vendors = await w.t.run((ctx) => ctx.db.query("vendors").collect());
    expect(vendors.map(({ name }) => name)).toEqual(["IndiGo"]);
  });
});

describe("phone app", () => {
  const push = (w: World, present: string[], label: string) =>
    w.actor.mutation(api.crm.fieldSync.pushHeadcountStop, {
      clientStopId: "stop-00000001",
      day: "2026-12-22",
      jobCardId: w.jobCardId,
      label,
      presentTravellerIds: present,
      startedAt: NOW,
    });
  test("a stop of two groups keeps the count of the group one no longer leads", async () => {
    const w = await world("oneGroup");
    const second = await alsoLead(w, w.theirs.travelBatchId);
    await push(w, [w.mine.travellerId, w.theirs.travellerId], "Airport");
    const before = await w.t.run((ctx) => ctx.db.query("fieldHeadcountStops").first());
    expect(before?.presentTravellerIds).toContain(w.theirs.travellerId);
    await w.t.run((ctx) => ctx.db.patch("tourManagerAssignments", second, { status: "Inactive" }));
    await outcome(push(w, [w.mine.travellerId], "Airport gate"));
    const after = await w.t.run((ctx) => ctx.db.query("fieldHeadcountStops").first());
    // Refused or merged, both are fine: the other group's count must still be there.
    expect(after?.presentTravellerIds).toContain(w.theirs.travellerId);
    expect(after?.expectedTravellerIds).toContain(w.theirs.travellerId);
  });
  test("an announcement to two groups keeps the ticks of the group one no longer leads", async () => {
    const w = await world("oneGroup");
    const second = await alsoLead(w, w.theirs.travelBatchId);
    const send = (seen: string[]) =>
      w.actor.mutation(api.crm.fieldSync.recordAnnouncement, {
        body: "Bus at 9",
        clientAnnouncementId: "a-1",
        jobCardId: w.jobCardId,
        recipientTravellerIds: [w.mine.travellerId, w.theirs.travellerId],
        seenByTravellerIds: seen,
        sharedAt: NOW,
      });
    await send([w.theirs.travellerId]);
    await w.t.run((ctx) => ctx.db.patch("tourManagerAssignments", second, { status: "Inactive" }));
    await outcome(send([]));
    const after = await w.t.run((ctx) => ctx.db.query("fieldAnnouncements").first());
    expect(after?.seenByTravellerIds).toEqual([w.theirs.travellerId]);
  });
});

describe("imports, whole path", () => {
  test("the same sheet works after Operations gives the whole Job Card", async () => {
    const w = await world("oneGroup");
    const sheet = [row("Traveller B", { specialRequests: "Aisle" })];
    const first = await importSheet(w, sheet);
    // Traveller B is hidden, and the row names no group.
    expect(first).toMatchObject({ failed: 1, updated: 0 });
    await w.t.run((ctx) =>
      ctx.db.patch("jobCards", w.jobCardId, { collaboratorStaffIds: [w.staffId] })
    );
    const second = await importSheet(w, sheet);
    expect(second).toMatchObject({ failed: 0, updated: 1 });
  });
  test("one passport number is one traveller on a trip", async () => {
    const ask = async (held: boolean) => {
      const w = await world("head");
      if (held) {
        await importSheet(w, [row("Traveller B", { passport: { number: "Z1234567" } })]);
      }
      await w.t.run(async (ctx) => {
        await ctx.db.patch("staffUsers", w.staffId, {
          roles: ["Tour Manager", "Operations", "Ticketing"],
        });
        await ctx.db.patch("jobCards", w.jobCardId, { assignedTourManagerStaffIds: [w.staffId] });
      });
      await alsoLead(w, w.mine.travelBatchId);
      const r = await importSheet(w, [
        row("Unknown Person", {
          passport: { number: "Z1234567" },
          travelBatchId: w.mine.travelBatchId,
        }),
      ]);
      return { created: r.created, failed: r.failed };
    };
    expect(await ask(false)).toEqual({ created: 1, failed: 0 });
    expect(await ask(true)).toEqual({ created: 0, failed: 1 });
  });
  test("one sheet key is one traveller on a trip", async () => {
    const w = await world("oneGroup");
    const ask = async (key: string) => {
      const r = await importSheet(w, [
        row("Somebody", { importKey: key, travelBatchId: w.mine.travelBatchId }),
      ]);
      return { created: r.created, failed: r.failed };
    };
    expect(await ask("key-Traveller B")).toEqual({ created: 0, failed: 1 });
    expect(await ask("key-nobody")).toEqual({ created: 1, failed: 0 });
  });
});

describe("guardians", () => {
  const minorWithHiddenGuardian = async () => {
    const w = await world("oneGroup");
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.mine.travellerId, {
        firstGuardianTravellerId: w.theirs.travellerId,
        isMinor: true,
      })
    );
    return w;
  };
  test("a guardian's age group has one plain refusal", async () => {
    const w = await world("oneGroup");
    await w.t.run((ctx) =>
      ctx.db.patch("travellers", w.theirs.travellerId, {
        firstGuardianTravellerId: w.mine.travellerId,
        isMinor: true,
      })
    );
    const said = await outcome(
      w.actor.mutation(api.crm.travellers.update, {
        isMinor: true,
        travellerId: w.mine.travellerId,
      })
    );
    expect(said).toBe(
      "This traveller's age group cannot be changed here. Ask Operations of this trip."
    );
  });
  test("an adult is not saved together with a guardian list", async () => {
    const w = await minorWithHiddenGuardian();
    const said: string[] = [];
    for (const seen of [undefined, { guardianTravellerIds: [], isMinor: true }]) {
      said.push(
        await outcome(
          w.actor.mutation(api.crm.travellers.update, {
            guardianTravellerIds: [],
            isMinor: false,
            seen,
            travellerId: w.mine.travellerId,
          })
        )
      );
      await w.t.run((ctx) =>
        ctx.db.patch("travellers", w.mine.travellerId, {
          firstGuardianTravellerId: w.theirs.travellerId,
          isMinor: true,
        })
      );
    }
    const refused = "Mark the traveller as a minor before linking a guardian.";
    expect(said).toEqual([refused, refused]);
  });
  test("a guardian list that is too long has one plain refusal", async () => {
    const w = await minorWithHiddenGuardian();
    const third = await addTraveller(w.t, w.jobCardId, "Third A", {
      travelBatchId: await batchId(w, w.mine.travelBatchId),
    });
    expect(
      await outcome(
        w.actor.mutation(api.crm.travellers.update, {
          guardianTravellerIds: [w.mine.withoutVisaId, third],
          travellerId: w.mine.travellerId,
        })
      )
    ).toBe("This traveller's guardians cannot be changed here. Ask Operations of this trip.");
  });
});

describe("receipts of an import", () => {
  const sheet = [row("Traveller A", { specialRequests: "Sheet" }), row("New One")];
  const wish = (w: World) =>
    w.t.run(async (ctx) => (await ctx.db.get("travellers", w.mine.travellerId))?.specialRequests);
  const byHand = (w: World) =>
    w.t.run((ctx) =>
      ctx.db.patch("travellers", w.mine.travellerId, { specialRequests: "By hand" })
    );
  /** An older receipt stands under the batch id alone. */
  const makeOld = (w: World) =>
    w.t.run(async (ctx) => {
      for (const receipt of await ctx.db.query("crmImportBatches").collect()) {
        await ctx.db.patch("crmImportBatches", receipt._id, {
          batchId: receipt.batchId.split(":").slice(0, -1).join(":"),
        });
      }
    });

  test("an own older one answers for a finished batch", async () => {
    const w = await world("head");
    const { created, updated } = await importSheet(w, sheet);
    await makeOld(w);
    await byHand(w);
    expect(await importSheet(w, sheet)).toMatchObject({ created, updated });
    expect(await wish(w)).toBe("By hand");
  });

  test("a batch that stopped is tried again, whoever has an older one", async () => {
    const w = await world("head");
    await importSheet(w, sheet);
    await makeOld(w);
    await byHand(w);
    await w.t.run(async (ctx) => {
      // A value the last upload wrote follows the sheet: that shows whether the row is read again.
      const guest = await ctx.db.get("travellers", w.mine.travellerId);
      if (guest) {
        await ctx.db.patch("travellers", guest._id, { importedValues: await everyValueOf(guest) });
      }
      const operation = await ctx.db.query("passengerImportOperations").first();
      if (operation) {
        await ctx.db.patch("passengerImportOperations", operation._id, { initiatedBy: "other" });
      }
    });
    // Its first two saves open the import and claim the batch.
    await expect(importSheet(w, sheet, 2)).rejects.toThrow("machine stopped");
    vi.setSystemTime(NOW + 3 * 60 * 60 * 1000);
    expect(await importSheet(w, sheet)).toMatchObject({ created: 0, failed: 0, updated: 2 });
    expect(await wish(w)).toBe("Sheet");
  });

  test("a finished batch still names the rows that failed", async () => {
    const w = await world("head");
    const rows = [row("Traveller A"), row("Lost", { travelBatchReference: "Nowhere" })];
    await importSheet(w, rows);
    const { completed, rowResults } = await importSheet(w, rows);
    expect(completed).toBe(true);
    expect(rowResults).toMatchObject([
      {
        disposition: "failed",
        id: "id-Lost",
        message: expect.stringContaining("Travel Batch not found for Nowhere."),
      },
    ]);
  });
});
