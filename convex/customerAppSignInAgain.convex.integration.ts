/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { components, internal } from "./_generated/api";
import { internalMutation } from "./_generated/server";
import betterAuthSchema from "./betterAuth/schema";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { SIGN_IN_DEVICE_HEADER, sha256Hex, signInRecipientDigest } from "./lib/customerAppSignIn";
import { magicLinkIdentifier } from "./lib/customerAppSignInVerification";
import schema from "./schema";
import { modules } from "./test.setup";

/**
 * Opening the customer app's sign-in link again after its answer was lost (ADR 0020), through the
 * real `/api/auth/magic-link/verify` route: the same phone gets the same session for a few
 * minutes, and everyone else is refused as before.
 */

const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const NOW = Date.parse("2026-12-10T06:00:00Z");
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const SITE = "https://sign-in-again.test";
const EMAIL = "traveller@example.test";
const PHONE = "P".repeat(43);
const OTHER_PHONE = "O".repeat(43);
const TOKEN = "TheLinkTokenThatWasEmailedToThem";

/** The server's own functions, or the same ones with noting the session always failing. */
function harness({ noteFails = false } = {}) {
  const t = convexTest({
    modules: noteFails
      ? {
          ...modules,
          "./customerAppAuth.ts": async () => ({
            ...(await import("./customerAppAuth")),
            recordSignInSession: internalMutation(() => {
              throw new Error("Synthetic failure of the note");
            }),
          }),
        }
      : modules,
    schema,
  });
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  return t;
}
type Harness = ReturnType<typeof harness>;

/** What requesting a link leaves behind: Better Auth's row and ours. */
async function emailedLink(t: Harness, token = TOKEN) {
  const tokenDigest = await sha256Hex(token);
  await t.mutation(components.betterAuth.adapter.create, {
    input: {
      data: {
        createdAt: Date.now(),
        expiresAt: Date.now() + 10 * MINUTE,
        identifier: magicLinkIdentifier(tokenDigest),
        updatedAt: Date.now(),
        value: JSON.stringify({ email: EMAIL, type: "magic-link" }),
      },
      model: "verification",
    },
  });
  await t.mutation(internal.customerAppAuth.recordSignInLink, {
    deviceDigest: await sha256Hex(PHONE),
    knownAccount: false,
    recipientDigest: await signInRecipientDigest(EMAIL),
    tokenDigest,
  });
}

interface Opened {
  /** Whether the answer drops the token of a login the phone had before. */
  clearsOldToken: boolean;
  cookie: string;
  session?: { id: string };
  status: number;
  token?: string;
  user?: { email: string };
}

/** The app opening the link: the token in the query and the phone's secret in the header. */
async function open(t: Harness, phone: string | null = PHONE, token = TOKEN): Promise<Opened> {
  const response = await t.fetch(`/api/auth/magic-link/verify?token=${token}`, {
    headers: phone === null ? {} : { [SIGN_IN_DEVICE_HEADER]: phone },
    redirect: "manual",
  });
  const cookies = response.headers.getSetCookie();
  const cookie = cookies.find((value) => value.includes("session_token="))?.split(";")[0] ?? "";
  const body: Omit<Opened, "clearsOldToken" | "cookie" | "status"> =
    response.status === 200 ? await response.json() : {};
  return {
    ...body,
    clearsOldToken: cookies.some((value) => /convex_jwt=;.*Max-Age=0/u.test(value)),
    cookie,
    status: response.status,
  };
}

async function sessionOf(t: Harness, cookie: string) {
  const response = await t.fetch("/api/auth/get-session", { headers: { cookie } });
  const body: { user?: { email: string } } | null = await response.json();
  return body?.user?.email ?? null;
}

async function rowsIn(t: Harness, model: "session" | "user") {
  const { page } = await t.query(components.betterAuth.adapter.findMany, {
    model,
    paginationOpts: { cursor: null, numItems: 100 },
  });
  return page;
}

const ENV = {
  BETTER_AUTH_SECRET: "synthetic-secret-for-sign-in-again-tests",
  CONVEX_SITE_URL: SITE,
  SITE_URL: SITE,
};

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const [name, value] of Object.entries(ENV)) {
    vi.stubEnv(name, value);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("opening a sign-in link again after its answer was lost", () => {
  test("the same phone gets the same session, as often as it needs, for five minutes", async () => {
    const t = harness();
    await emailedLink(t);
    const lost = await open(t);
    expect([lost.status, lost.clearsOldToken]).toEqual([200, true]);
    for (const minutes of [0, 1, 5]) {
      vi.setSystemTime(NOW + minutes * MINUTE);
      const again = await open(t);
      expect(again).toEqual(lost);
      expect(await sessionOf(t, again.cookie)).toBe(EMAIL);
    }
    expect(await rowsIn(t, "session")).toHaveLength(1);
    expect(await rowsIn(t, "user")).toHaveLength(1);

    vi.setSystemTime(NOW + 5 * MINUTE + SECOND);
    expect((await open(t)).status).toBe(401);
    // Refusing the link leaves the session it opened alone.
    expect(await sessionOf(t, lost.cookie)).toBe(EMAIL);
  });

  test("the time runs from the first open, so a link opened late can still be tried again", async () => {
    const t = harness();
    await emailedLink(t);
    vi.setSystemTime(NOW + 9 * MINUTE);
    const lost = await open(t);
    vi.setSystemTime(NOW + 12 * MINUTE);
    expect((await open(t)).token).toBe(lost.token);
    vi.setSystemTime(NOW + 14 * MINUTE + SECOND);
    expect((await open(t)).status).toBe(401);
  });

  test("another phone, a wrong or missing secret and another link stay refused", async () => {
    const t = harness();
    await emailedLink(t);
    expect((await open(t, OTHER_PHONE)).status).toBe(401);
    expect((await open(t)).status).toBe(200);
    expect((await open(t, OTHER_PHONE)).status).toBe(401);
    expect((await open(t, "short")).status).toBe(401);
    expect((await open(t, null)).status).toBe(401);
    expect((await open(t, PHONE, "AnotherLinkTokenNobodyWasEverSent")).status).toBe(401);
    // None of them used up the phone's own second try.
    expect((await open(t)).status).toBe(200);
  });

  test("after signing out, the link signs nobody in", async () => {
    const t = harness();
    await emailedLink(t);
    const { cookie } = await open(t);
    const signOut = await t.fetch("/api/auth/sign-out", {
      body: "{}",
      headers: { "content-type": "application/json", cookie, origin: SITE },
      method: "POST",
    });
    expect(signOut.status).toBe(200);
    expect((await open(t)).status).toBe(401);
    expect(await rowsIn(t, "session")).toEqual([]);
  });

  test("after the account is deleted, the link signs nobody in", async () => {
    const t = harness();
    await emailedLink(t);
    await open(t);
    const [user] = await rowsIn(t, "user");
    await t.run((ctx) =>
      eraseCustomerAccount(ctx, {
        betterAuthUserIds: [String(user?._id)],
        entitlements: "revoke",
        identityIds: [],
        loginEmails: [EMAIL],
        now: NOW,
        tombstone: "deleted-account:test",
      })
    );
    expect(await rowsIn(t, "user")).toEqual([]);
    expect((await open(t)).status).toBe(401);
    expect(await rowsIn(t, "user")).toEqual([]);
  });

  test("an address that became staff, or left the account, gets no second answer", async () => {
    const t = harness();
    await emailedLink(t);
    await open(t);
    const staffId = await t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: "synthetic",
        createdAt: NOW,
        email: EMAIL,
        emailNormalized: EMAIL,
        name: "Synthetic Staff",
        roles: ["Operations"],
        updatedAt: NOW,
      })
    );
    expect((await open(t)).status).toBe(401);
    await t.run((ctx) => ctx.db.delete("staffUsers", staffId));
    expect((await open(t)).status).toBe(200);

    const [user] = await rowsIn(t, "user");
    await t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { email: "someone.else@example.test" },
        where: [{ field: "_id", value: String(user?._id) }],
      },
    });
    expect((await open(t)).status).toBe(401);
  });

  test("signing in works even when the session cannot be noted; the link is then used", async () => {
    const t = harness({ noteFails: true });
    await emailedLink(t);
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const first = await open(t);
    expect([first.status, await sessionOf(t, first.cookie)]).toEqual([200, EMAIL]);
    expect(log.mock.calls.flat().join()).toContain("customer_app.sign_in_session_record_failed");
    log.mockRestore();
    expect((await open(t)).status).toBe(401);
    expect(await rowsIn(t, "session")).toHaveLength(1);
  });

  test("a link whose first open made no session stays used", async () => {
    const t = harness();
    await emailedLink(t);
    // The server stopped after the device check: nothing was answered, and nothing is given now.
    const tokenDigest = await sha256Hex(TOKEN);
    await t.mutation(internal.customerAppAuth.consumeSignInDevice, {
      deviceSecret: PHONE,
      tokenDigest,
    });
    expect((await open(t)).status).toBe(401);
    expect(await rowsIn(t, "session")).toEqual([]);
  });
});
