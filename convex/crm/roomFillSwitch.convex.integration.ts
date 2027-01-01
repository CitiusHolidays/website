import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../_generated/api";
import { addPerson, NOW, settle, staff, testDb, trip } from "./operations.fixture";

/** Every way Automatic rooms go back on gives a room to who came while they were off. */
const DAY = 24 * 60 * 60 * 1000;
const HALF_AN_HOUR = 30 * 60 * 1000;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW - DAY, toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.stubEnv("OPERATIONAL_CONTROL_TARGET_ID", "local-convex");
  vi.stubEnv("VERCEL_ENV", "development");
  vi.stubEnv("OPERATIONAL_CONTROL_SOURCE_REVISION", "working-tree");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test.each(["the switch", "Undo", "the timer"] as const)("back on by %s", async (way) => {
  const t = testDb();
  const admin = await staff(t, "Admin", ["Admin"]);
  const target = {
    expectedTargetDeployment: "local-convex",
    expectedTargetEnvironment: "development",
    expectedTargetRevision: "working-tree",
    reason: "Made-up change of the rooms",
  };
  await t.mutation(internal.crm.settings.activateOperationalControlPlane, {
    ...target,
    commandId: crypto.randomUUID(),
    expectedRevision: 0,
  });
  const turn = (
    state: "disabled" | "enabled",
    expectedRevision: number,
    restorationAfterMs: number | null = null
  ) =>
    admin.as.mutation(api.crm.settings.applyOperationalChangeSet, {
      ...target,
      changes: [{ expectedRevision, key: "operations.automatic_rooms", state }],
      commandId: crypto.randomUUID(),
      restorationAfterMs,
    });
  const newTrip = async (code: string, names: readonly string[]) => {
    const jobCardId = await trip(t, code);
    await admin.as.mutation(api.crm.ops.createHotel, { jobCardId, name: "Hotel Example" });
    for (const name of names) {
      await addPerson(admin, jobCardId, name);
    }
    return jobCardId;
  };
  const rooms = async (jobCardId: Awaited<ReturnType<typeof newTrip>>) => {
    const found = await admin.as.query(api.crm.rooms.getTripRooms, { jobCardId });
    return {
      offered: found?.fillOffered,
      rooms: found?.groups.flatMap((group) => group.rooms).length,
    };
  };
  // This one has people from before the switch, so it waits for its button.
  const old = await newTrip("JC-OLD", ["Early One", "Early Two"]);
  await settle(t);
  vi.setSystemTime(NOW);
  await turn("enabled", 1);
  await settle(t);
  const running = await newTrip("JC-RUNNING", ["Guest One", "Guest Two"]);
  await settle(t);
  expect(await rooms(running)).toMatchObject({ rooms: 1 });

  const { changeSetId } = await turn("disabled", 2, way === "the timer" ? HALF_AN_HOUR : null);
  for (const name of ["Guest Three", "Guest Four"]) {
    await addPerson(admin, running, name);
  }
  if (way !== "the timer") {
    await settle(t);
    expect(await rooms(running)).toMatchObject({ rooms: 1 });
  }
  if (way === "the switch") {
    await turn("enabled", 3);
  } else if (way === "Undo") {
    await admin.as.mutation(api.crm.settings.undoOperationalChangeSet, {
      ...target,
      changeSetId,
      commandId: crypto.randomUUID(),
    });
  }
  await settle(t);
  expect(await rooms(running)).toMatchObject({ rooms: 2 });
  expect(await rooms(old)).toEqual({ offered: true, rooms: 0 });
});
