import { api } from "@convex/_generated/api";
import { workDateFor } from "@convex/crm/officeCheckInVerification";
import schema from "@convex/schema";
import { seedEarlier } from "@convex/seedClock.fixture";
import { modules } from "@convex/test.setup";
import { fromPartial } from "@total-typescript/shoehorn";
import { type FunctionArgs, type FunctionReference, getFunctionName } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { handleOfficeCheckIn } from "./gateway";
import { submitOfficeCheckIn } from "./submit";

// Synthetic staff, office and documentation IP/profile data only. The browser
// `submitOfficeCheckIn` posts through the real gateway handler into the real
// test Convex mutation, with the first reply lost after the commit.

const ISSUER = "https://office-submit.test";
const SECRET = "office-submit-gateway-secret";
const SUBJECT = "delhi_rep";
const OFFICE_TIME_ZONE = "Asia/Kolkata";
const NO_LOCATION = { kind: "not_requested" } as const;
// 2026-03-30 18:29:59.500Z is 23:59:59.500 IST; one second later is 31 March IST.
const IST_MIDNIGHT = Date.parse("2026-03-30T18:30:00.000Z");

type Test = ReturnType<typeof createHarness>;
type Options = NonNullable<Parameters<typeof handleOfficeCheckIn>[1]>;
type Send = NonNullable<Options["send"]>;
interface GatewayArgs {
  gatewaySecret: string;
  location: FunctionArgs<typeof api.crm.officeCheckIns.clockInViaGateway>["location"];
  observedIp: string | null;
  pressId?: string;
}

function createHarness() {
  return convexTest({ modules, schema, transactionLimits: true });
}

const keys = ["NEXT_PUBLIC_CONVEX_URL", "OFFICE_CHECK_IN_GATEWAY_SECRET"] as const;
const originalEnv = Object.fromEntries(keys.map((key) => [key, process.env[key]]));

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(IST_MIDNIGHT);
  process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud";
  process.env.OFFICE_CHECK_IN_GATEWAY_SECRET = SECRET;
});

afterEach(() => {
  vi.useRealTimers();
  for (const key of keys) {
    if (originalEnv[key] === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = originalEnv[key];
    }
  }
});

async function seed(t: Test) {
  const backToNow = seedEarlier();
  const now = Date.now();
  const officeId = await t.run(async (ctx) =>
    ctx.db.insert("offices", {
      active: true,
      city: "Delhi",
      code: "DEL",
      createdAt: now,
      name: "Delhi HQ",
      updatedAt: now,
    })
  );
  const staffId = await t.run(async (ctx) =>
    ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|${SUBJECT}`,
      createdAt: now,
      email: `${SUBJECT}@office.test`,
      emailNormalized: `${SUBJECT}@office.test`,
      name: "Delhi Rep",
      officeId,
      roles: ["Sales"],
      updatedAt: now,
    })
  );
  backToNow();
  return { officeId, staffId };
}

function gatewayOptions(t: Test): Options {
  const identity = {
    email: `${SUBJECT}@office.test`,
    issuer: ISSUER,
    subject: SUBJECT,
    tokenIdentifier: `${ISSUER}|${SUBJECT}`,
  };
  const send = fromPartial<Send>(async (ref: FunctionReference<"mutation">, args: GatewayArgs) => {
    const authed = t.withIdentity(identity);
    if (getFunctionName(ref) === "crm/officeCheckIns:clockInViaGateway") {
      return await authed.mutation(api.crm.officeCheckIns.clockInViaGateway, args);
    }
    if (getFunctionName(ref) === "crm/officeCheckIns:clockOutViaGateway") {
      return await authed.mutation(api.crm.officeCheckIns.clockOutViaGateway, args);
    }
    throw new Error(`Unexpected mutation ${getFunctionName(ref)}`);
  });
  return {
    env: { OFFICE_CHECK_IN_GATEWAY_SECRET: SECRET },
    send,
    tokenFor: async () => "verified-jwt",
  };
}

/**
 * A browser fetch stand-in that really posts through `handleOfficeCheckIn`.
 * With `loseFirst`, the first request commits on the server and its reply is
 * thrown away, exactly as a connection dropped after the write.
 */
function gatewayFetcher(t: Test, { loseFirst = false } = {}) {
  let calls = 0;
  const firstLost = Promise.withResolvers<void>();
  const rawFetcher = async (path: string, init?: RequestInit) => {
    calls += 1;
    const request = new Request(`https://citus.test${path}`, {
      body: String(init?.body ?? ""),
      headers: { "content-type": "application/json", origin: "https://citus.test" },
      method: "POST",
    });
    const response = await handleOfficeCheckIn(request, gatewayOptions(t));
    if (loseFirst && calls === 1) {
      firstLost.resolve();
      throw new TypeError("reply lost after the server committed");
    }
    return response;
  };
  return { calls: () => calls, fetcher: rawFetcher, firstLost: firstLost.promise };
}

async function allCheckIns(t: Test) {
  return await t.run(async (ctx) => ctx.db.query("officeCheckIns").collect());
}

interface PostedCheckInBody {
  action?: string;
  pressId?: string;
  targetCheckInId?: string;
}

function postedCheckInBody(init?: RequestInit): PostedCheckInBody {
  const parsed = JSON.parse(String(init?.body ?? ""));
  if (!isRuntimeObject(parsed)) {
    throw new Error("Expected a posted JSON object");
  }
  const body: PostedCheckInBody = {};
  if ("action" in parsed && isRuntimeString(parsed.action)) {
    body.action = parsed.action;
  }
  if ("pressId" in parsed && isRuntimeString(parsed.pressId)) {
    body.pressId = parsed.pressId;
  }
  if ("targetCheckInId" in parsed && isRuntimeString(parsed.targetCheckInId)) {
    body.targetCheckInId = parsed.targetCheckInId;
  }
  return body;
}

async function submitLostThenRetry(t: Test, start: number, retryDelayMs: number) {
  vi.setSystemTime(start);
  const { fetcher, firstLost } = gatewayFetcher(t, { loseFirst: true });
  const pending = submitOfficeCheckIn(
    { action: "clock_in", location: NO_LOCATION },
    fetcher,
    retryDelayMs
  );
  await firstLost;
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(retryDelayMs);
  return { fetcher, result: await pending };
}

describe("Submit -> gateway -> real check-in mutation with a lost reply", () => {
  test("One lost clock-in reply across IST midnight records one session, and the next press works", async () => {
    const start = IST_MIDNIGHT - 500; // 23:59:59.500 IST on 30 March
    const t = createHarness();
    await seed(t);
    vi.setSystemTime(start);
    const { fetcher, firstLost } = gatewayFetcher(t, { loseFirst: true });
    const pending = submitOfficeCheckIn(
      { action: "clock_in", location: NO_LOCATION },
      fetcher
      // default retry delay: one second
    );
    await firstLost;
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    const result = await pending;
    expect(result).toEqual({ ok: true, replayed: false });
    expect(Date.now()).toBe(start + 1000);
    expect(workDateFor(Date.now(), OFFICE_TIME_ZONE)).toBe("2026-03-31");

    const firstRows = await allCheckIns(t);
    expect(firstRows).toHaveLength(1);
    expect(firstRows[0]).toMatchObject({
      clockInAt: start,
      source: "self",
      status: "open",
      workDate: "2026-03-30",
    });

    // The next press is a new press: it closes the one session it finds.
    vi.setSystemTime(start + 2000);
    const next = await submitOfficeCheckIn({ action: "clock_out", location: NO_LOCATION }, fetcher);
    expect(next).toEqual({ ok: true, replayed: false });
    const after = await allCheckIns(t);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      _id: firstRows[0]?._id,
      clockOutAt: start + 2000,
      status: "closed",
      workDate: "2026-03-30",
    });
  });

  test("One lost clock-out reply across IST midnight closes one session, and the next press works", async () => {
    const start = IST_MIDNIGHT - 500; // 23:59:59.500 IST on 30 March
    const t = createHarness();
    await seed(t);
    vi.setSystemTime(start - 8 * 60 * 60 * 1000);
    const opened = await submitOfficeCheckIn(
      { action: "clock_in", location: NO_LOCATION },
      gatewayFetcher(t).fetcher
    );
    expect(opened).toEqual({ ok: true, replayed: false });
    const [session] = await allCheckIns(t);
    expect(session).toMatchObject({ status: "open", workDate: "2026-03-30" });

    vi.setSystemTime(start);
    const { fetcher, firstLost } = gatewayFetcher(t, { loseFirst: true });
    const pending = submitOfficeCheckIn({ action: "clock_out", location: NO_LOCATION }, fetcher);
    await firstLost;
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await pending).toEqual({ ok: true, replayed: false });

    const closedRows = await allCheckIns(t);
    expect(closedRows).toHaveLength(1);
    expect(closedRows[0]).toMatchObject({
      _id: session?._id,
      clockOutAt: start,
      status: "closed",
    });

    // The next press clocks in again as a new session, without touching the closed one.
    const next = await submitOfficeCheckIn({ action: "clock_in", location: NO_LOCATION }, fetcher);
    expect(next).toEqual({ ok: true, replayed: false });
    const after = await allCheckIns(t);
    expect(after).toHaveLength(2);
    expect(after.find((row) => row._id === session?._id)).toMatchObject({
      clockOutAt: start,
      status: "closed",
    });
    expect(after.find((row) => row._id !== session?._id)).toMatchObject({
      status: "open",
      workDate: "2026-03-31",
    });
  });

  for (const offset of [-1500, -1001, -999, -1, 0, 1, 500]) {
    test(`Generated clock-in reply loss ${offset} ms from IST midnight keeps one session per press`, async () => {
      const start = IST_MIDNIGHT + offset;
      const t = createHarness();
      await seed(t);
      const { result, fetcher } = await submitLostThenRetry(t, start, 1000);
      expect(result).toEqual({ ok: true, replayed: false });
      const rows = await allCheckIns(t);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        clockInAt: start,
        status: "open",
        workDate: workDateFor(start, OFFICE_TIME_ZONE),
      });

      // A normal next press still works after the replayed retry.
      vi.setSystemTime(start + 2000);
      const next = await submitOfficeCheckIn(
        { action: "clock_out", location: NO_LOCATION },
        fetcher
      );
      expect(next).toEqual({ ok: true, replayed: false });
      const closed = await allCheckIns(t);
      expect(closed).toHaveLength(1);
      expect(closed[0]).toMatchObject({
        clockOutAt: start + 2000,
        status: "closed",
        workDate: workDateFor(start, OFFICE_TIME_ZONE),
      });
    });
  }

  for (const offset of [-1000, -501, -1, 0, 500]) {
    test(`Generated clock-out reply loss ${offset} ms from IST midnight closes one session per press`, async () => {
      const start = IST_MIDNIGHT + offset;
      const t = createHarness();
      await seed(t);
      vi.setSystemTime(start - 8 * 60 * 60 * 1000);
      await submitOfficeCheckIn(
        { action: "clock_in", location: NO_LOCATION },
        gatewayFetcher(t).fetcher
      );
      const [session] = await allCheckIns(t);
      vi.setSystemTime(start);
      const { fetcher, firstLost } = gatewayFetcher(t, { loseFirst: true });
      const pending = submitOfficeCheckIn(
        { action: "clock_out", location: NO_LOCATION },
        fetcher,
        1000
      );
      await firstLost;
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ ok: true, replayed: false });
      const rows = await allCheckIns(t);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        _id: session?._id,
        clockOutAt: start,
        status: "closed",
      });
    });
  }

  test("A second tab's replay during a lost clock-in reply cannot invalidate the first press across midnight", async () => {
    const start = IST_MIDNIGHT - 500;
    const t = createHarness();
    await seed(t);
    vi.setSystemTime(start);
    const first = gatewayFetcher(t, { loseFirst: true });
    const pending = submitOfficeCheckIn(
      { action: "clock_in", location: NO_LOCATION },
      first.fetcher
    );
    await first.firstLost;
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(250);
    const intervening = await submitOfficeCheckIn(
      { action: "clock_in", location: NO_LOCATION },
      gatewayFetcher(t).fetcher
    );
    expect(intervening).toEqual({ ok: true, replayed: true });
    await vi.advanceTimersByTimeAsync(750);
    expect(await pending).toEqual({ ok: true, replayed: false });
    expect(first.calls()).toBe(2);
    const rows = await allCheckIns(t);
    expect(rows.map((row) => row.workDate)).toEqual(["2026-03-30"]);
    expect(rows[0]).toMatchObject({
      clockInAt: start,
      status: "open",
      workDate: "2026-03-30",
    });
    const audit = await t.run(async (ctx) => ctx.db.query("officeCheckInAudit").collect());
    expect(audit.filter((event) => event.kind === "clock_in")).toHaveLength(1);
    expect(audit.filter((event) => event.kind === "clock_in_retry")).toHaveLength(0);
  });

  for (const offset of [-1500, -1000, -501, -1, 0, 500]) {
    test(`An automatic retry of an undelivered targeted clock-out leaves its replacement open at ${offset} ms from IST midnight`, async () => {
      const t = createHarness();
      await seed(t);
      const start = IST_MIDNIGHT + offset;
      vi.setSystemTime(start);
      const next = gatewayFetcher(t).fetcher;
      expect(
        await submitOfficeCheckIn({ action: "clock_in", location: NO_LOCATION }, next)
      ).toEqual({
        ok: true,
        replayed: false,
      });
      const [original] = await allCheckIns(t);
      expect(original).toMatchObject({ status: "open" });

      const dropped = Promise.withResolvers<void>();
      const observed: unknown[] = [];
      const bodies: PostedCheckInBody[] = [];
      let sends = 0;
      const targetedFetcher: typeof next = async (path, init) => {
        sends += 1;
        bodies.push(postedCheckInBody(init));
        if (sends === 1) {
          dropped.resolve();
          throw new TypeError("request never reached the server");
        }
        const request = new Request(`https://citus.test${path}`, {
          body: String(init?.body ?? ""),
          headers: { "content-type": "application/json", origin: "https://citus.test" },
          method: "POST",
        });
        const response = await handleOfficeCheckIn(request, gatewayOptions(t));
        observed.push(await response.clone().json());
        return response;
      };
      const pending = submitOfficeCheckIn(
        { action: "clock_out", location: NO_LOCATION, targetCheckInId: original?._id },
        targetedFetcher
      );
      await dropped.promise;
      await vi.advanceTimersByTimeAsync(0);
      expect(bodies[0]).toMatchObject({
        action: "clock_out",
        targetCheckInId: original?._id,
      });
      // A second tab closes the original and clocks in again during recovery.
      expect(
        await submitOfficeCheckIn({ action: "clock_out", location: NO_LOCATION }, next)
      ).toEqual({ ok: true, replayed: false });
      expect(
        await submitOfficeCheckIn({ action: "clock_in", location: NO_LOCATION }, next)
      ).toEqual({
        ok: true,
        replayed: false,
      });
      const replacement = (await allCheckIns(t)).find((row) => row._id !== original?._id);
      expect(replacement).toMatchObject({ status: "open" });

      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toEqual({ ok: true, replayed: false });
      expect(sends).toBe(2);
      expect(bodies[1]).toEqual(bodies[0]);
      expect(observed).toEqual([{ ok: true, replayed: true }]);
      const storedReplacement = await t.run(async (ctx) =>
        replacement ? ctx.db.get("officeCheckIns", replacement._id) : null
      );
      expect(storedReplacement).toMatchObject({ status: "open" });
      const storedOriginal = await t.run(async (ctx) =>
        original ? ctx.db.get("officeCheckIns", original._id) : null
      );
      expect(storedOriginal).toMatchObject({ status: "closed" });
      const audit = await t.run(async (ctx) => ctx.db.query("officeCheckInAudit").collect());
      expect(audit.filter((event) => event.kind === "clock_out")).toHaveLength(1);
    });
  }
});
