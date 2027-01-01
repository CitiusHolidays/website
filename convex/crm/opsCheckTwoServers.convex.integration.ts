import { afterEach, expect, test, vi } from "vitest";
import { stubServer } from "../../test-helpers/fakeGoogleDrive";
import {
  ACCOUNT,
  endHarness,
  passportPage,
  person,
  type TripHarness,
  tripHarness,
} from "../../test-helpers/tripPassportHarness";
import { api, internal } from "../_generated/api";

/**
 * Independent review: a test server and live on one Google account and one OAuth client.
 * `live` and `trial` have a database each and share one fake Drive. As Google describes it, taking
 * back one token takes back all the client holds for that account; the fake is told to do so.
 */

const HALF_HOUR = 31 * 60 * 1000;
const connectionActions = internal.crm.googleDriveConnectionActions;

afterEach(endHarness);

async function pair() {
  const live = await tripHarness({ drive: "off" });
  const { drive } = live;
  const trial = await tripHarness({ drive: "off" });
  const tokens = new Map<string, boolean>();
  let refuseRevoke = false;
  const shared = async (input: string, init?: RequestInit) => {
    const form = new URLSearchParams(String(init?.body ?? ""));
    if (input.endsWith("/revoke")) {
      if (refuseRevoke) {
        return new Response("{}", { status: 503 });
      }
      for (const token of tokens.keys()) {
        tokens.set(token, false);
      }
      return new Response(null, { status: 200 });
    }
    const old = form.get("refresh_token");
    if (old && tokens.get(old) === false) {
      return new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 });
    }
    const response = await drive.fetch(input, init);
    if (form.get("grant_type") === "authorization_code") {
      const { refresh_token } = await response.clone().json();
      tokens.set(refresh_token, true);
    }
    return response;
  };
  vi.stubGlobal("fetch", shared);
  const on = async <Result>(server: "live" | "trial", work: () => Promise<Result>) => {
    vi.stubEnv("CONVEX_SITE_URL", `https://${server}.convex.site`);
    stubServer(vi.stubEnv, server === "live" ? "production" : "development");
    return await work();
  };
  const connect = async (server: "live" | "trial", h: TripHarness) =>
    await on(server, async () => {
      await h.connect(ACCOUNT);
      await h.settle();
    });
  return {
    connect,
    drive,
    live,
    on,
    refuse: (yes: boolean) => {
      refuseRevoke = yes;
    },
    trial,
  };
}

const stateOf = async (h: TripHarness) =>
  (await h.as("admin").query(api.crm.googleDriveConnection.getConnectionStatus, {})).state;

async function trips(p: Awaited<ReturnType<typeof pair>>) {
  await p.connect("live", p.live);
  await p.connect("trial", p.trial);
  const [liveTrip, trialTrip] = await Promise.all([p.live.jobCard(), p.trial.jobCard()]);
  await p.on("live", () =>
    p.live.drop(liveTrip, [passportPage(person(1)), passportPage(person(2))])
  );
  const liveFolders = p.drive.folders().map(({ id }) => id);
  const isLive = new Set(liveFolders);
  await p.on("trial", () => p.trial.drop(trialTrip, [passportPage(person(1))]));
  const trialFolders = p.drive
    .folders()
    .map(({ id }) => id)
    .filter((id) => !isLive.has(id));
  expect(liveFolders).toHaveLength(1);
  expect(trialFolders).toHaveLength(1);
  return { liveFolder: liveFolders[0], liveTrip, trialFolder: trialFolders[0], trialTrip };
}

test("erase, clean up and sweep of one server leave the other's folder and files", async () => {
  const p = await pair();
  const { liveFolder, trialFolder, trialTrip } = await trips(p);
  const asked: string[] = [];
  const before = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    asked.push(`${init?.method ?? "GET"} ${decodeURIComponent(input)} ${String(init?.body ?? "")}`);
    return await before(input, init);
  });
  await p.on("trial", async () => {
    await p.trial.sweep();
    await p.trial.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, {
      jobCardId: trialTrip,
    });
    await p.trial.settle();
    await p.trial.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    await p.trial.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
  });
  expect(p.drive.folders().map(({ id }) => id)).toEqual([liveFolder]);
  expect(p.drive.filesIn(trialFolder)).toEqual([]);
  expect(p.drive.filesIn(liveFolder)).toHaveLength(2);
  const liveIds = [liveFolder, ...p.drive.filesIn(liveFolder).map(({ id }) => id)];
  expect(
    asked.filter((call) => liveIds.some((id) => call.includes(`${id}'`) || call.includes(`${id}?`)))
  ).toEqual([]);
});

test("a lost temporary copy of the other server stays, at clean up and at Disconnect", async () => {
  const p = await pair();
  await p.connect("live", p.live);
  await p.connect("trial", p.trial);
  const marks = (server: string) => ({
    appProperties: {
      citiusMadeAt: String(Date.now()),
      citiusTemporaryCopyOf: `${server}.convex.site`,
    },
  });
  p.drive.addTempDoc("lost-live", "x", marks("live"));
  p.drive.addTempDoc("lost-trial", "x", marks("trial"));
  vi.setSystemTime(Date.now() + HALF_HOUR);
  await p.on("trial", () =>
    p.trial.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {})
  );
  expect(p.drive.liveTempDocs()).toEqual(["lost-live"]);
  await p.on("trial", () =>
    p.trial.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})
  );
  expect(p.drive.liveTempDocs()).toEqual(["lost-live"]);
});

test("Disconnect on one server leaves the other connected", async () => {
  const p = await pair();
  await p.connect("live", p.live);
  await p.connect("trial", p.trial);
  await p.on("trial", () =>
    p.trial.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})
  );
  await p.on("live", () => p.live.t.action(internal.crm.tripPassportActions.cleanDrive, {}));
  expect(await stateOf(p.live)).toBe("connected");
});

test("a Connect that is refused on one server leaves the other connected", async () => {
  const p = await pair();
  await p.connect("live", p.live);
  p.drive.state.accountLookupFails = true;
  await p.on("trial", async () => {
    const { authorizationUrl } = await p.trial
      .as("admin")
      .action(api.crm.googleDriveConnectionActions.startConnection, {});
    const outcome = await p.trial.t.action(connectionActions.completeConnection, {
      code: "good-code",
      state: new URL(authorizationUrl).searchParams.get("state") ?? "",
    });
    expect(outcome).toBe("google_error");
  });
  p.drive.state.accountLookupFails = false;
  await p.on("live", () => p.live.t.action(internal.crm.tripPassportActions.cleanDrive, {}));
  expect(await stateOf(p.live)).toBe("connected");
});

test.each(["Retry", "the job"])(
  "a revoke left over on one server, tried again by %s, leaves the other connected",
  async (how) => {
    const p = await pair();
    await p.connect("trial", p.trial);
    p.refuse(true);
    await p.on("trial", () =>
      p.trial.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})
    );
    p.refuse(false);
    await p.connect("live", p.live);
    vi.setSystemTime(Date.now() + 24 * HALF_HOUR);
    await p.on("trial", async () => {
      if (how === "Retry") {
        await p.trial.as("admin").action(api.crm.googleDriveConnectionActions.retryRevocations, {});
      } else {
        await p.trial.t.action(internal.crm.googleDriveMaintenanceActions.maintain, {});
      }
    });
    await p.on("live", () => p.live.t.action(internal.crm.tripPassportActions.cleanDrive, {}));
    expect(await stateOf(p.live)).toBe("connected");
  }
);

test("a server whose database is a copy of live's leaves live's folder and files", async () => {
  const p = await pair();
  const { liveFolder, liveTrip, trialTrip } = await trips(p);
  const rows = await p.live.t.run(async (ctx) => ({
    files: await ctx.db
      .query("tripPassportFiles")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", liveTrip))
      .collect(),
    folders: await ctx.db
      .query("tripPassportFolders")
      .withIndex("by_jobCardId", (q) => q.eq("jobCardId", liveTrip))
      .collect(),
  }));
  // The copied rows, under the same trip of the copy.
  await p.trial.t.run(async (ctx) => {
    const own = await ctx.db.query("tripPassportFiles").first();
    if (!own) {
      throw new Error("The copy has no file of its own");
    }
    const { dropId } = own;
    await Promise.all([
      ...rows.files.map(({ _creationTime, _id, ...file }) =>
        ctx.db.insert("tripPassportFiles", {
          ...file,
          dropId,
          jobCardId: trialTrip,
          storageId: undefined,
          travellerId: undefined,
        })
      ),
      ...rows.folders.map(({ _creationTime, _id, ...folder }) =>
        ctx.db.insert("tripPassportFolders", { ...folder, jobCardId: trialTrip })
      ),
    ]);
  });
  await p.on("trial", async () => {
    await p.trial.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, {
      jobCardId: trialTrip,
    });
    await p.trial.settle();
    await p.trial.t.action(internal.crm.tripPassportActions.cleanDrive, {});
    await p.trial.settle();
  });
  expect(p.drive.folders().map(({ id }) => id)).toContain(liveFolder);
  expect(p.drive.filesIn(liveFolder)).toHaveLength(2);
});

test("rows from before the marks are live's, and no other server deletes by them", async () => {
  const p = await pair();
  const { trialFolder, trialTrip } = await trips(p);
  // As if live had made them, before the marks, and the database was copied from there.
  await p.trial.t.run(async (ctx) => {
    const [files, folders] = await Promise.all([
      ctx.db.query("tripPassportFiles").collect(),
      ctx.db.query("tripPassportFolders").collect(),
    ]);
    await Promise.all([
      ...files.map(({ _id }) => ctx.db.patch("tripPassportFiles", _id, { driveServer: undefined })),
      ...folders.map(({ _id }) => ctx.db.patch("tripPassportFolders", _id, { server: undefined })),
    ]);
  });
  await p.on("trial", async () => {
    await p.trial.t.mutation(internal.crm.tripPassportCleanup.eraseTripStep, {
      jobCardId: trialTrip,
    });
    await p.trial.settle();
  });
  expect(p.drive.filesIn(trialFolder)).toHaveLength(1);
});

test("after a Disconnect elsewhere this server goes on with its folder and files", async () => {
  const p = await pair();
  const { liveFolder, liveTrip } = await trips(p);
  expect(
    await p.on("trial", () =>
      p.trial.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})
    )
  ).toEqual({ letGo: true, revoked: false });
  expect(await stateOf(p.trial)).toBe("not_connected");
  await p.on("live", () => p.live.drop(liveTrip, [passportPage(person(3))]));
  expect(await stateOf(p.live)).toBe("connected");
  expect(p.drive.filesIn(liveFolder)).toHaveLength(3);
});

test("Disconnect on live takes the permission back at Google, as before", async () => {
  const p = await pair();
  await p.connect("live", p.live);
  await p.connect("trial", p.trial);
  expect(
    await p.on("live", () =>
      p.live.as("admin").action(api.crm.googleDriveConnectionActions.disconnect, {})
    )
  ).toEqual({ revoked: true });
  await p.on("trial", () => p.trial.t.action(internal.crm.tripPassportActions.cleanDrive, {}));
  expect(await stateOf(p.trial)).toBe("needs_reconnect");
});

test.each(["disconnect", "retryRevocations"] as const)(
  "a server that cannot tell which one it is says so to the Admin (%s), and changes nothing",
  async (press) => {
    const p = await pair();
    await p.connect("live", p.live);
    vi.stubEnv("VERCEL_ENV", "");
    await expect(
      p.live.as("admin").action(api.crm.googleDriveConnectionActions[press], {})
    ).rejects.toThrow("cannot tell whether it is the live one");
    expect(await stateOf(p.live)).toBe("connected");
  }
);
