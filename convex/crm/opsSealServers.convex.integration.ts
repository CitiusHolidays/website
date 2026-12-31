import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  ACCOUNT,
  endHarness,
  passportPage,
  person,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";

afterEach(endHarness);
const actions = api.crm.googleDriveConnectionActions;
const LIVE = {
  CONVEX_SITE_URL: "https://live.convex.site",
  OPERATIONAL_CONTROL_SOURCE_REVISION: "r1",
  OPERATIONAL_CONTROL_TARGET_ID: "live",
  VERCEL_ENV: "production",
};
const TRIAL = {
  CONVEX_SITE_URL: "https://trial.convex.site",
  OPERATIONAL_CONTROL_SOURCE_REVISION: "r0",
  OPERATIONAL_CONTROL_TARGET_ID: "trial",
  VERCEL_ENV: "development",
};
type Env = typeof LIVE;
const be = (env: Env) => {
  for (const [k, v] of Object.entries(env)) {
    vi.stubEnv(k, v);
  }
};

/** Live with work of every kind behind it. The same database under other settings is a full copy of it. */
async function live() {
  be(LIVE);
  const h = await tripHarness({ drive: "off" });
  be(LIVE);
  await h.connect(ACCOUNT);
  await h.settle();
  const [trip, old] = await Promise.all([h.jobCard(), h.jobCard()]);
  await h.drop(
    trip,
    [1, 2, 3, 4].map((n) => passportPage(person(n)))
  );
  await h.drop(
    old,
    [7, 8].map((n) => passportPage(person(n)))
  );
  const folder = h.drive.folders()[0].id;
  h.drive.addFile(folder, {
    id: "by-hand",
    isOurs: false,
    mimeType: "image/jpeg",
    name: "x.jpg",
    ocrText: passportPage(person(5)),
  });
  await h.sweep();
  h.drive.addTempDoc("doc-lost", "by-hand", {
    appProperties: { citiusMadeAt: String(Date.now()), citiusTemporaryCopyOf: "live.convex.site" },
  });
  for (const id of ["doc-marked", "doc-old"]) {
    h.drive.addTempDoc(id, "by-hand");
  }
  await h.t.run(async (ctx) => {
    const row = {
      accountEmail: ACCOUNT,
      attempts: 0,
      createdAt: Date.now(),
      exhausted: false,
      generation: 1,
      nextAttemptAt: Date.now(),
    };
    await ctx.db.insert("passportNameScanTempDocs", {
      ...row,
      driveFileId: "doc-marked",
      server: "live.convex.site",
    });
    await ctx.db.insert("passportNameScanTempDocs", { ...row, driveFileId: "doc-old" });
  });
  // A deletion that still waits.
  const [one] = await h.all("tripPassportFiles");
  await h.t.run(async (ctx) => {
    const { generation: _g, ...row } = {
      accountEmail: ACCOUNT,
      attempts: 0,
      createdAt: Date.now(),
      exhausted: false,
      generation: 1,
      nextAttemptAt: Date.now(),
    };
    await ctx.db.insert("tripPassportDriveDeletions", {
      ...row,
      driveFileId: one.driveFileId ?? "",
      jobCardId: trip,
      kind: "file",
      server: "live.convex.site",
    });
  });
  const drive = () => ({
    docs: h.drive.liveTempDocs().sort(),
    files: h.drive
      .folders()
      .flatMap(({ id }) => h.drive.filesIn(id).map((f) => `${id}/${f.id}/${f.name}`))
      .sort(),
    folders: h.drive
      .folders()
      .map(({ id, name, trashed }) => `${id} ${name} ${trashed}`)
      .sort(),
  });
  return { drive, h, old, trip };
}

/** Every press and timer that can reach Drive or Google's permission. */
async function everything({ h, old, trip }: Awaited<ReturnType<typeof live>>) {
  const notes: string[] = [];
  const go = async <Result>(name: string, work: () => Promise<Result>) => {
    try {
      await work();
      await h.settle();
    } catch (error) {
      notes.push(
        `${name}: ${String(error instanceof ConvexError ? error.data : error).slice(0, 90)}`
      );
    }
  };
  const head = h.as("ops-head");
  const admin = h.as("admin");
  const files = await h.all("tripPassportFiles");
  const at = (n: number) => files.filter((f) => f.jobCardId === trip)[n];
  await go("clean", () => h.t.action(internal.crm.tripPassportActions.cleanDrive, {}));
  await go("maintain", () => h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {}));
  await go("sweep", () => h.sweep());
  await go("not for trip", async () => {
    const f = await h.t.run((ctx) => ctx.db.get("tripPassportFiles", at(0)._id));
    await head.mutation(api.crm.tripPassports.notForThisTrip, {
      fileId: at(0)._id,
      revision: f?.revision ?? 0,
    });
  });
  await go("delete person", async () => {
    const { travellerId } = at(1);
    if (travellerId) {
      await head.mutation(api.crm.travellers.remove, { travellerId });
    }
  });
  await go("delete passport", async () => {
    const { travellerId } = at(2);
    if (travellerId) {
      await admin.action(api.crm.passportActions.removePassport, { travellerId });
    }
  });
  await go("rename person", async () => {
    const { travellerId } = at(3);
    if (travellerId) {
      await head.mutation(api.crm.travellers.update, {
        fullName: "OTHER NAME",
        givenName: "OTHER",
        surname: "NAME",
        travellerId,
      });
    }
  });
  await go("rename trip", () =>
    head.mutation(api.crm.jobCards.update, { clientName: "New Name", jobCardId: trip })
  );
  await go("same picture again", () =>
    h.drop(trip, [passportPage(person(5)), passportPage(person(1))])
  );
  await go("clear docs by hand", () =>
    admin.mutation(api.crm.googleDriveConnection.clearLeftoverTempDocs, { accountEmail: ACCOUNT })
  );
  await go("clear files by hand", () =>
    admin.mutation(api.crm.tripPassportCleanup.clearDeletedByHand, {
      accountEmail: ACCOUNT,
      driveFileIds: files.map((f) => f.driveFileId ?? ""),
    })
  );
  await go("erase trip", () =>
    h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId: old })
  );
  vi.setSystemTime(Date.parse("2027-08-01T19:15:00Z"));
  await go("retention", () => h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {}));
  await go("maintain late", () =>
    h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {})
  );
  await go("disconnect", () => admin.action(actions.disconnect, {}));
  await go("retry", () => admin.action(actions.retryRevocations, {}));
  for (const fault of ["accountLookupFails", "scope", "code"] as const) {
    await go(`half sign in ${fault}`, async () => {
      const scope = h.drive.state.grantedScope;
      if (fault === "accountLookupFails") {
        h.drive.state.accountLookupFails = true;
      }
      if (fault === "scope") {
        h.drive.state.grantedScope = "";
      }
      try {
        const { authorizationUrl } = await admin.action(actions.startConnection, {});
        await h.t.action(internal.crm.googleDriveConnectionActions.completeConnection, {
          code: fault === "code" ? "bad" : "good-code",
          state: new URL(authorizationUrl).searchParams.get("state") ?? "",
        });
      } finally {
        h.drive.state.accountLookupFails = false;
        h.drive.state.grantedScope = scope;
      }
    });
  }
  vi.setSystemTime(Date.now() + 40 * 86_400_000);
  await go("job after", () => h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {}));
  await go("connect again", () => h.connect(ACCOUNT));
  await go("sweep after", () => h.sweep());
  await go("job last", () => h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {}));
  return notes;
}

const lostOf = (
  before: ReturnType<Awaited<ReturnType<typeof live>>["drive"]>,
  after: typeof before
) => {
  const there = new Set([...after.docs, ...after.files, ...after.folders]);
  return [...before.docs, ...before.files, ...before.folders].filter((one) => !there.has(one));
};
describe("a full copy of live's database on another server, every press and timer", () => {
  test.each([
    ["right values", TRIAL],
    ["a preview", { ...TRIAL, VERCEL_ENV: "preview" }],
    ["VERCEL_ENV missing", { ...TRIAL, VERCEL_ENV: "" }],
    ["VERCEL_ENV misspelt", { ...TRIAL, VERCEL_ENV: "Production" }],
    ["no target", { ...TRIAL, OPERATIONAL_CONTROL_TARGET_ID: "" }],
    ["no revision", { ...TRIAL, OPERATIONAL_CONTROL_SOURCE_REVISION: "" }],
  ] satisfies [string, Env][])(
    "%s: nothing of live's is lost or even looked at",
    async (_name, env) => {
      const w = await live();
      const before = w.drive();
      w.h.drive.state.revoked.length = 0;
      const from = w.h.drive.calls.length;
      be(env);
      await everything(w);
      const ids = [
        ...before.docs,
        ...before.files.map((f) => f.split("/")[1]),
        ...before.folders.map((f) => f.split(" ")[0]),
      ];
      expect(w.h.drive.state.revoked).toEqual([]);
      expect(lostOf(before, w.drive())).toEqual([]);
      expect(
        w.h.drive.calls.slice(from).filter((call) => ids.some((id) => call.endsWith(`/${id}`)))
      ).toEqual([]);
    }
  );
});
test("a grant left over on a server that lost its settings waits, and Google is not asked by the job", async () => {
  const w = await live();
  w.h.drive.state.revokeFails = true;
  await w.h.as("admin").action(actions.disconnect, {});
  w.h.drive.state.revokeFails = false;
  w.h.drive.state.revoked.length = 0;
  be({ ...LIVE, VERCEL_ENV: "" });
  vi.setSystemTime(Date.now() + 2 * 86_400_000);
  await w.h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
  expect(w.h.drive.state.revoked).toEqual([]);
  be(LIVE);
  await w.h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
  expect(w.h.drive.state.revoked).toHaveLength(1);
});
test("live under another address: a trip that is erased leaves nothing in Drive that nobody is told of", async () => {
  const w = await live();
  be({ ...LIVE, CONVEX_SITE_URL: "https://api.citius.example" });
  await w.h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId: w.trip });
  await w.h.settle();
  const status = await w.h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
  const told = new Set(
    status.leftoverPassports.flatMap(({ files }) => files.map(({ driveFileId }) => driveFileId))
  );
  const left = w.h.drive.filesIn("reserved-1").filter(({ isOurs, id }) => isOurs && !told.has(id));
  expect(left).toEqual([]);
});
test("a batch whose own dates are made earlier waits 14 days, for its people too", async () => {
  const h = await tripHarness();
  const trip = await h.jobCard({ travelEndDate: "2026-02-12", travelStartDate: "2026-02-01" });
  await h.drop(trip, [passportPage(person(1))]);
  const head = h.as("ops-head");
  const [{ id }, [who]] = await Promise.all([
    head.mutation(api.crm.jobCards.createTravelBatch, {
      jobCardId: String(trip),
      travelEndDate: "2027-02-12",
      travelStartDate: "2027-02-01",
    }),
    h.all("travellers"),
  ]);
  await head.mutation(api.crm.travellers.updateMany, {
    travelBatchId: id,
    travellerIds: [who._id],
  });
  await h.t.run(async (ctx) => {
    await Promise.all([
      ctx.db.patch("jobCards", trip, { tripEndMovedAt: undefined }),
      ctx.db.patch("travelBatches", id, { tripEndMovedAt: undefined }),
    ]);
  });
  vi.setSystemTime(Date.parse("2027-02-20T06:00:00Z"));
  await head.mutation(api.crm.jobCards.updateTravelBatch, {
    travelBatchId: id,
    travelEndDate: "2026-02-12",
    travelStartDate: "2026-02-01",
  });
  const night = async (at: string) => {
    vi.setSystemTime(Date.parse(at));
    await h.t.mutation(internal.crm.retention.passportScans.purgeExpired, {});
    await h.settle();
  };
  await night("2027-02-21T19:15:00Z");
  expect(await h.all("passportDetails")).toHaveLength(1);
  await night("2027-03-08T19:15:00Z");
  expect(await h.all("passportDetails")).toHaveLength(0);
});

const listOf = async (h: Awaited<ReturnType<typeof live>>["h"]) =>
  await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {});
test("live under another address lists what already waited and the temporary copies, and deletes none by itself", async () => {
  const w = await live();
  be({ ...LIVE, CONVEX_SITE_URL: "https://api.citius.example" });
  const before = w.drive();
  vi.setSystemTime(Date.now() + 31 * 60_000);
  await w.h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
  await w.h.settle();
  const status = await listOf(w.h);
  expect(status.leftoverPassports).toMatchObject([
    { files: [{ kind: "file" }], madeBy: "live.convex.site" },
  ]);
  expect(status.leftoverTempDocs).toMatchObject([{ count: 1 }]);
  // The copy from before the marks is still live's to delete.
  expect(lostOf(before, w.drive())).toEqual(["doc-old"]);
});
test("a copy of live's data on another server: its list says who made them, and nothing in Drive goes", async () => {
  const w = await live();
  be(TRIAL);
  const before = w.drive();
  await w.h.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, { jobCardId: w.trip });
  await w.h.settle();
  const status = await listOf(w.h);
  expect(status.leftoverTempDocs).toEqual([]);
  expect(status.leftoverPassports.map(({ madeBy }) => madeBy)).toEqual(["live.convex.site"]);
  await w.h.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
  await w.h.settle();
  expect(w.drive()).toEqual(before);
});
