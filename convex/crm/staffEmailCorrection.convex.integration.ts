/// <reference types="vite/client" />
import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import betterAuthSchema from "../betterAuth/schema";
import schema from "../schema";
import { modules } from "../test.setup";

/** The office corrects a mistyped staff email: the person can then sign in, at that address only. */

const betterAuthModules = import.meta.glob([
  "../betterAuth/**/*.ts",
  "!../betterAuth/**/*.test.ts",
]);
const ISSUER = "https://staff-email.test";
const ORIGIN = "http://localhost:3000";
const TYPO = "prya@citius.test";
const RIGHT = "priya@citius.test";
let mailedTo: string[] = [];

async function harness() {
  const t = convexTest({ modules, schema });
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  rateLimiterTest.register(t, "rateLimiter");
  const now = Date.now();
  await t.run(async (ctx) => {
    await ctx.db.insert("authIdentityLinks", {
      canonicalAuthUserId: `${ISSUER}|admin`,
      createdAt: now,
      legacyAuthUserId: "admin",
      status: "linked",
      updatedAt: now,
    });
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: "admin",
      createdAt: now,
      email: "admin@citius.test",
      emailNormalized: "admin@citius.test",
      name: "Admin",
      roles: ["Admin"],
      updatedAt: now,
    });
  });
  return { admin: t.withIdentity({ issuer: ISSUER, subject: "admin" }), t };
}

type Harness = Awaited<ReturnType<typeof harness>>;

async function save({ admin, t }: Harness, email: string, staffId?: string) {
  const { id } = await admin.mutation(api.crm.staff.upsertStaff, {
    active: true,
    email,
    name: "Priya",
    roles: ["Sales"],
    staffId,
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  return id;
}

function account({ t }: Harness, email: string) {
  return t.query(components.betterAuth.adapter.findOne, {
    model: "user",
    where: [{ field: "email", value: email }],
  });
}

async function linkedAccount({ t }: Harness, staffId: Id<"staffUsers">) {
  return (await t.run((ctx) => ctx.db.get("staffUsers", staffId)))?.authUserId;
}

/** The person verifies their address and sets a password through the link they were mailed. */
async function finishSetup({ t }: Harness, email: string, password: string) {
  await t.mutation(components.betterAuth.adapter.updateOne, {
    input: {
      model: "user",
      update: { emailVerified: true },
      where: [{ field: "email", value: email }],
    },
  });
  const token = await resetToken({ t }, email);
  expect((await post({ t }, "/reset-password", { newPassword: password, token })).status).toBe(200);
}

async function resetToken({ t }: Pick<Harness, "t">, email: string) {
  await post({ t }, "/request-password-reset", { email });
  const links = await t.query(components.betterAuth.adapter.findMany, {
    model: "verification",
    paginationOpts: { cursor: null, numItems: 10 },
    where: [{ field: "identifier", operator: "starts_with", value: "reset-password:" }],
  });
  return String(links.page.at(-1)?.identifier).slice("reset-password:".length);
}

function post({ t }: Pick<Harness, "t">, path: string, body: Record<string, string>) {
  return t.fetch(`/api/auth${path}`, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json", origin: ORIGIN },
    method: "POST",
  });
}

async function canSignIn(h: Harness, email: string, password: string) {
  return (await post(h, "/sign-in/email", { email, password })).status === 200;
}

function pressSendSetup({ admin }: Harness, staffId: Id<"staffUsers">) {
  // Called directly, the sign-in library waits on a timer that a fake clock never fires.
  vi.useRealTimers();
  return admin.action(api.crm.staffAction.startStaffOnboarding, { staffId });
}

beforeEach(() => {
  vi.useFakeTimers();
  mailedTo = [];
  vi.stubEnv("BETTER_AUTH_SECRET", "staff-email-correction-test-secret-0123456789");
  vi.stubEnv("SITE_URL", ORIGIN);
  vi.stubEnv("RESEND_API_KEY", "re_test_not_real");
  vi.stubEnv("RESEND_FROM_EMAIL", "crm@citius.test");
  vi.stubGlobal("fetch", (_url: string, init: { body: string }) => {
    mailedTo.push(String([JSON.parse(init.body).to].flat()[0]));
    return Promise.resolve(Response.json({ id: `mail-${mailedTo.length}` }));
  });
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Correcting a staff email", { timeout: 60_000 }, () => {
  test("invites a new joiner at the right address, and they can sign in", async () => {
    const h = await harness();
    const staffId = await save(h, TYPO);
    mailedTo = [];

    await save(h, RIGHT, staffId);

    expect(mailedTo).toEqual([RIGHT]);
    expect(await account(h, TYPO)).toBeNull();
    expect(await linkedAccount(h, staffId)).toBe(String((await account(h, RIGHT))?._id));
    await finishSetup(h, RIGHT, "priyas-own-password");
    expect(await canSignIn(h, RIGHT, "priyas-own-password")).toBe(true);
  });

  test("the setup button works after the correction", async () => {
    const h = await harness();
    const staffId = await save(h, TYPO);
    await save(h, RIGHT, staffId);
    mailedTo = [];

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(mailedTo).toEqual([RIGHT]);
  });

  test("moves a working sign-in only when setup is sent, and shuts the old address out", async () => {
    const h = await harness();
    const staffId = await save(h, TYPO);
    await finishSetup(h, TYPO, "old-password-1");
    const before = await linkedAccount(h, staffId);

    await save(h, RIGHT, staffId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const unusedLink = await resetToken(h, TYPO);

    await pressSendSetup(h, staffId);

    // The same account: records that name it as their owner still do.
    expect(await linkedAccount(h, staffId)).toBe(before);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(false);
    expect(await canSignIn(h, RIGHT, "old-password-1")).toBe(false);
    const reused = await post(h, "/reset-password", {
      newPassword: "taken-1234",
      token: unusedLink,
    });
    expect(reused.status).toBe(400);
    await finishSetup(h, RIGHT, "priyas-own-password");
    expect(await canSignIn(h, RIGHT, "priyas-own-password")).toBe(true);
  });

  test("uses the account the right address already has, without its password", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    const staffId = await save(h, TYPO);

    await save(h, RIGHT, staffId);

    expect(await linkedAccount(h, staffId)).toBe(String((await account(h, RIGHT))?._id));
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "email", value: RIGHT }],
      },
    });
    expect(await canSignIn(h, RIGHT, "chosen-before-1")).toBe(false);
  });
});
