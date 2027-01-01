import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  installImportEncryptionKey,
  setup,
  sheetRow,
} from "../../test-helpers/passengerImportHarness";
import { api, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import {
  addPerson,
  guessedKinds,
  NOW,
  type Staff,
  settle,
  staff,
  switchAutomaticRooms,
  testDb,
  trip,
} from "./operations.fixture";

/** One test for each check of the rule that could be taken out without any other test noticing. */
const { rooms, travellers, visa } = api.crm;
const { putBack } = api.crm.putBack;
installImportEncryptionKey();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

async function world(size = 1, fields: Partial<Doc<"travellers">> = {}) {
  const t = testDb();
  const [alpha, beta, jobCardId] = await Promise.all([
    staff(t, "Alpha", ["Operations Head"]),
    staff(t, "Beta", ["Operations Head"]),
    trip(t, "JC-1", { confirmedPax: size }),
  ]);
  const ids: Id<"travellers">[] = [];
  for (let n = 0; n < size; n += 1) {
    ids.push(await addPerson(alpha, jobCardId, `Guest ${n + 1}`));
  }
  await t.run(async (ctx) => {
    await Promise.all(ids.map((id) => ctx.db.patch("travellers", id, fields)));
  });
  await settle(t);
  const read = async () =>
    (await alpha.as.query(rooms.getTripRooms, { jobCardId })) ?? expect.fail("No rooms");
  return {
    alpha,
    beta,
    /** A hotel, and the switch on after these people came; the button is pressed. */
    filled: async () => {
      vi.setSystemTime(Date.now() + 1000);
      await switchAutomaticRooms(t, "enabled", Date.now());
      await t.mutation(internal.crm.roomFill.fillOpenTrips, {});
      await alpha.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Hotel Example" });
      await settle(t);
      await alpha.as.mutation(rooms.fillNow, { jobCardId });
      await settle(t);
    },
    get: async (id: Id<"travellers">) =>
      (await t.run((ctx) => ctx.db.get("travellers", id))) ?? expect.fail("No guest"),
    hub: (who: Staff, travelHub: string, press: string, people = ids) =>
      who.as.mutation(travellers.updateMany, { press, travelHub, travellerIds: people }),
    ids,
    jobCardId,
    read,
    t,
  };
}

test("same press keeps first: a press in two writes goes back to what was before both", async () => {
  const { alpha, get, hub, ids } = await world();
  await hub(alpha, "East", "a");
  await hub(alpha, "West", "a");
  await alpha.as.mutation(putBack, { field: "travelHub", press: "a", travellerIds: ids });
  expect((await get(ids[0])).travelHub ?? "").toBe("");
});

test("updateMany not new: who had it from a colleague is no part of the press", async () => {
  const { alpha, beta, get, hub, ids } = await world();
  await hub(beta, "East", "b");
  expect((await hub(alpha, "East", "a")).changedIds).toEqual([]);
  const back = await alpha.as.mutation(putBack, {
    field: "travelHub",
    press: "a",
    travellerIds: ids,
  });
  expect(back.changed).toBe(0);
  expect((await get(ids[0])).travelHub).toBe("East");
});

test("setCallingStatus chosen: the same status said again by a colleague stands", async () => {
  const { alpha, beta, get, ids } = await world();
  await alpha.as.mutation(travellers.updateMany, {
    callingStatus: "Done",
    press: "a",
    travellerIds: ids,
  });
  await beta.as.mutation(travellers.updateCallingStatus, {
    callingStatus: "Done",
    travellerId: ids[0],
  });
  await alpha.as.mutation(putBack, { field: "callingStatus", press: "a", travellerIds: ids });
  expect((await get(ids[0])).callingStatus).toBe("Done");
});

test("takeVisaBack record with text: a colleague's appointment keeps the record", async () => {
  const { alpha, beta, ids, t } = await world(1, { visaRequired: true, visaStatus: "Not Started" });
  const record = () => t.run((ctx) => ctx.db.query("visaRecords").first());
  await t.run(async (ctx) => {
    const old = await ctx.db.query("visaRecords").first();
    if (old) {
      await ctx.db.delete("visaRecords", old._id);
    }
  });
  await alpha.as.mutation(visa.setMany, { press: "a", status: "Submitted", travellerIds: ids });
  await beta.as.mutation(visa.updateRecord, {
    appointmentDate: "2027-01-03",
    visaRecordId: String((await record())?._id),
  });
  await alpha.as.mutation(putBack, { field: "visaStatus", press: "a", travellerIds: ids });
  expect(await record()).toMatchObject({ appointmentDate: "2027-01-03", status: "Not Started" });
});

test("undoMove who may not share: a stranger in the old room by now", async () => {
  const { alpha, beta, ids, jobCardId, t } = await world(2);
  await t.run((ctx) => ctx.db.patch("travellers", ids[1], { gender: "Female" }).then(() => null));
  const first = await alpha.as.mutation(rooms.moveToRoom, {
    to: { kind: "newRoom" },
    travellerId: ids[0],
  });
  // One after the other: this is the way out of that room.
  expect(first.room).toBeTruthy();
  const out = await alpha.as.mutation(rooms.moveToRoom, {
    to: { kind: "noRoom" },
    travellerId: ids[0],
  });
  await beta.as.mutation(rooms.moveToRoom, {
    to: { kind: "room", room: String(first.room), seenPeople: [] },
    travellerId: ids[1],
  });
  await expect(
    alpha.as.mutation(rooms.undoMove, {
      before: out.before,
      press: out.press,
      seenRoom: "",
      travellerId: ids[0],
    })
  ).rejects.toThrow("may not share");
  expect(jobCardId).toBeDefined();
});

test("confirmRoom kind: a kind confirmed again with the room stands", async () => {
  const { alpha, beta, get, ids, jobCardId } = await world(1, { notRecordedFields: ["roomType"] });
  const given = await alpha.as.mutation(rooms.moveToRoom, {
    to: { kind: "newRoom" },
    travellerId: ids[0],
  });
  await alpha.as.mutation(travellers.updateMany, {
    press: "a",
    roomType: "Single",
    travellerIds: ids,
  });
  await beta.as.mutation(rooms.confirmRoom, {
    jobCardId,
    room: String(given.room),
    seenPeople: ids,
  });
  await alpha.as.mutation(putBack, { field: "roomType", press: "a", travellerIds: ids });
  expect((await get(ids[0])).roomType).toBe("Single");
});

test("confirmRoomTypes who travels: somebody cancelled since the question is left alone", async () => {
  const { alpha, beta, get, ids, jobCardId } = await world(1, { notRecordedFields: ["roomType"] });
  const people = await guessedKinds(alpha, jobCardId);
  await beta.as.mutation(rooms.setTravelling, { travellerId: ids[0], travelling: false });
  const answer = await alpha.as.mutation(rooms.confirmRoomTypes, { jobCardId, people });
  expect(answer.people).toBe(0);
  expect((await get(ids[0])).notRecordedFields).toEqual(["roomType"]);
});

test("leaveRoomOfGroup by a sheet: a sheet that moves a guest leaves the old room behind", async () => {
  const f = await setup();
  const jobCardId = String(f.jobCardId);
  const dates = { travelEndDate: "2027-01-12", travelStartDate: "2027-01-05" };
  const upload = async (travelBatchReference: string, roomType: "Single" | "Twin") => {
    // SAFETY: a row of the shared sheet fixture, which the import's own validator checks again.
    await f.ops.action(api.crm.importActions.commitPassengerImport, {
      jobCardId: f.jobCardId,
      rows: [
        {
          ...sheetRow("GUEST", "ONE"),
          importKind: "rooming" as const,
          roomType,
          travelBatchReference,
        },
      ] as never,
    });
    await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const references: string[] = [];
  for (let n = 0; n < 2; n += 1) {
    const { id } = await f.ops.mutation(api.crm.jobCards.createTravelBatch, {
      jobCardId,
      ...dates,
    });
    // SAFETY: the id comes from the function that made this row.
    const row = await f.t.run((ctx) => ctx.db.get("travelBatches", id as Id<"travelBatches">));
    references.push(row?.batchReference ?? "");
  }
  await upload(references[0], "Twin");
  const one = async () =>
    (await f.t.run((ctx) => ctx.db.query("travellers").collect())).find(({ fullName }) =>
      fullName.includes("ONE")
    ) ?? expect.fail("No guest");
  const before = await one();
  await f.ops.mutation(rooms.moveToRoom, { to: { kind: "newRoom" }, travellerId: before._id });
  expect((await one()).hotelAllocation).toBe("Room 1");
  await upload(references[1], "Twin");
  const after = await one();
  expect(after.travelBatchId).not.toBe(before.travelBatchId);
  expect(after.hotelAllocation ?? "").toBe("");
});

test("undoNextPart after a new filling: a late part leaves the new rooms alone", async () => {
  const { alpha, filled, jobCardId, read, t } = await world(302);
  await filled();
  const runId = (await read()).firstFilling?.id ?? expect.fail("No filling");
  await alpha.as.mutation(rooms.undoRun, { runId });
  await settle(t);
  // The same run, taken for not finished, as a part that comes late finds it.
  await t.run((ctx) =>
    ctx.db.patch("roomFillRuns", runId, { undoneAt: undefined }).then(() => null)
  );
  await t.run((ctx) =>
    ctx.db.patch("roomFillRuns", runId, { undoneByName: undefined }).then(() => null)
  );
  await alpha.as.mutation(rooms.fillNow, { jobCardId });
  await settle(t);
  const full = (await read()).groups[0].rooms.length;
  expect(full).toBe(151);
  await t.mutation(internal.crm.rooms.undoNextPart, { runId, savedBy: "x" });
  await settle(t);
  expect((await read()).groups[0].rooms).toHaveLength(full);
}, 60_000);

test("openFirstFilling of this press: a filling of before the last press is not offered", async () => {
  const { alpha, filled, jobCardId, read, t } = await world(2);
  await filled();
  const runId = (await read()).firstFilling?.id ?? expect.fail("No filling");
  await t.run(async (ctx) => {
    const start = await ctx.db.query("roomFillStarts").first();
    if (start) {
      await ctx.db.patch("roomFillStarts", start._id, { decidedAt: Date.now() + 1 });
    }
  });
  expect((await read()).firstFilling).toBeNull();
  expect([alpha, jobCardId, runId]).toHaveLength(3);
});
