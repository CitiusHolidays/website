/// <reference types="vite/client" />

import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { fromAny } from "@total-typescript/shoehorn";
import { getFunctionAddress } from "convex/server";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { saved } from "../../test-helpers/saved";
import { api, components, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { ActionCtx } from "../_generated/server";
import betterAuthSchema from "../betterAuth/schema";
import schema from "../schema";
import { modules } from "../test.setup";
import { provisionStaffUser } from "./staffAction";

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

interface Invitation {
  _handler: (
    ctx: Pick<ActionCtx, "runMutation" | "runQuery">,
    args: { email: string; name: string; staffId: Id<"staffUsers"> }
  ) => Promise<{ ok: boolean }>;
}
const firstInvitation = fromAny<Invitation, unknown>(provisionStaffUser);

type Harness = Awaited<ReturnType<typeof harness>>;

async function save({ admin, t }: Harness, email: string, staffId?: string) {
  const { id } = saved(
    await admin.mutation(api.crm.staff.upsertStaff, {
      active: true,
      email,
      name: "Priya",
      roles: ["Sales"],
      staffId,
    })
  );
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

async function authUserId(h: Harness, email: string) {
  return String((await account(h, email))?._id);
}

async function authAccountState({ t }: Harness, userId: string) {
  return await t.run(async (ctx) => {
    const many = async (model: "account" | "session") =>
      (
        await ctx.runQuery(components.betterAuth.adapter.findMany, {
          model,
          paginationOpts: { cursor: null, numItems: 50 },
          where: [{ field: "userId", value: userId }],
        })
      ).page;
    const [accounts, sessions, verifications] = await Promise.all([
      many("account"),
      many("session"),
      ctx.runQuery(components.betterAuth.adapter.findMany, {
        model: "verification",
        paginationOpts: { cursor: null, numItems: 50 },
        where: [{ field: "value", value: userId }],
      }),
    ]);
    return { accounts, sessions, verifications: verifications.page };
  });
}

async function addGoogleAccount({ t }: Harness, userId: string) {
  const now = Date.now();
  await t.mutation(components.betterAuth.adapter.create, {
    input: {
      data: {
        accountId: `google-${userId}`,
        createdAt: now,
        providerId: "google",
        updatedAt: now,
        userId,
      },
      model: "account",
    },
  });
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
    const body = JSON.parse(init.body);
    mailedTo.push(String([body.to].flat()[0]));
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

  test("invites only the right address when it is corrected before the first invitation", async () => {
    const h = await harness();
    const person = { active: true, name: "Priya", roles: ["Sales"] };
    const { id: staffId } = saved(
      await h.admin.mutation(api.crm.staff.upsertStaff, {
        ...person,
        email: TYPO,
      })
    );
    await h.admin.mutation(api.crm.staff.upsertStaff, { ...person, email: RIGHT, staffId });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(mailedTo).toEqual([RIGHT]);
    expect(await account(h, TYPO)).toBeNull();
    expect(await linkedAccount(h, staffId)).toBe(String((await account(h, RIGHT))?._id));
  });

  /**
   * The first invitation, with the correction landing just before its `step`th call to the database or
   * the mail service. `overtakes`: what the correction plans also runs before the invitation goes on.
   */
  async function correctedAt(step: number, overtakes: boolean) {
    const h = await harness();
    mailedTo = [];
    vi.useFakeTimers();
    const person = { active: true, name: "Priya", roles: ["Sales"] };
    const { id: staffId } = saved(
      await h.admin.mutation(api.crm.staff.upsertStaff, {
        ...person,
        email: TYPO,
      })
    );
    // Drops the planned run: it is run here instead, one call at a time.
    vi.useRealTimers();
    const seen = { before: "", linked: false, mailed: false };
    let steps = 0;
    const reach = async (call: string) => {
      steps += 1;
      if (steps !== step) {
        return;
      }
      seen.before = call;
      seen.linked = Boolean(await linkedAccount(h, staffId));
      seen.mailed = mailedTo.length > 0;
      await h.admin.mutation(api.crm.staff.upsertStaff, { ...person, email: RIGHT, staffId });
      if (overtakes) {
        await h.t.action(internal.crm.staffAction.inviteAtCorrectedEmail, { staffId });
      }
    };
    const send = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      await reach("mail");
      return await send(url, init);
    });
    await h.t.action(async (ctx) => {
      const reachCall = (call: Parameters<typeof getFunctionAddress>[0]) =>
        reach(Object.values(getFunctionAddress(call)).join());
      const stepped: Pick<ActionCtx, "runMutation" | "runQuery"> = {
        runMutation: async (mutation, ...args) => {
          await reachCall(mutation);
          return await ctx.runMutation(mutation, ...args);
        },
        runQuery: async (query, ...args) => {
          await reachCall(query);
          return await ctx.runQuery(query, ...args);
        },
      };
      await firstInvitation._handler(
        { ...ctx, ...stepped },
        { email: TYPO, name: "Priya", staffId }
      );
    });
    await vi.waitFor(async () => {
      const planned = await h.t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
      const followUps = planned.filter(({ name }) => name.includes("inviteAtCorrectedEmail"));
      expect(followUps.every(({ state }) => state.kind === "success")).toBe(true);
    }, 20_000);
    vi.stubGlobal("fetch", send);
    return { h, seen, staffId };
  }

  test.each([
    { overtakes: false, when: "after the invitation" },
    { overtakes: true, when: "in the middle of it" },
  ])(
    "corrected at any step of the first invitation, the right address gets exactly one, sent $when",
    async ({ overtakes }) => {
      const moments = new Set<string>();
      for (let step = 1, reached = true; reached; step += 1) {
        const { h, seen, staffId } = await correctedAt(step, overtakes);
        reached = seen.before !== "";
        if (reached) {
          const right = String((await account(h, RIGHT))?._id);
          expect({
            linkedToRight: (await linkedAccount(h, staffId)) === right,
            step,
            toRight: mailedTo.filter((to) => to === RIGHT).length,
            typoAccount: Boolean(await account(h, TYPO)),
          }).toEqual({ linkedToRight: true, step, toRight: 1, typoAccount: false });
          moments.add(`linked ${seen.linked}, mailed ${seen.mailed}`);
        }
      }
      expect([...moments]).toEqual([
        "linked false, mailed false",
        "linked false, mailed true",
        "linked true, mailed true",
      ]);
    }
  );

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

  test("sends one setup email on the first press when the corrected address already has an account", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await save(h, TYPO);
    await finishSetup(h, TYPO, "old-password-1");
    await save(h, RIGHT, staffId);
    mailedTo = [];

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(mailedTo).toEqual([RIGHT]);
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(false);
    await finishSetup(h, RIGHT, "priyas-own-password");
    expect(await canSignIn(h, RIGHT, "priyas-own-password")).toBe(true);
  });

  test("uses password setup when the corrected address already has a verified account", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "email", value: RIGHT }],
      },
    });
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await save(h, TYPO);
    await finishSetup(h, TYPO, "old-password-1");
    await save(h, RIGHT, staffId);
    mailedTo = [];

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("password_setup_sent");
    expect(mailedTo).toEqual([RIGHT]);
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    const staff = await h.t.run((ctx) => ctx.db.get("staffUsers", staffId));
    expect(staff?.pendingPasswordSetup).toBe(false);
  });

  test("invites unverified staff at the corrected address without a failed scheduled action", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await save(h, TYPO);
    mailedTo = [];
    const errorSpy = vi.spyOn(console, "error");

    await h.admin.mutation(api.crm.staff.upsertStaff, {
      active: true,
      email: RIGHT,
      name: "Priya",
      roles: ["Sales"],
      staffId,
    });
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(errorSpy.mock.calls).toEqual([]);
    expect(mailedTo).toEqual([RIGHT]);
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    const staff = await h.t.run((ctx) => ctx.db.get("staffUsers", staffId));
    expect(staff?.pendingPasswordSetup).toBe(true);
  });

  test("removes the old account's passwords, links, sessions and tokens on collision", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await save(h, TYPO);
    await finishSetup(h, TYPO, "old-password-1");
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const oldAuthUserId = String(await linkedAccount(h, staffId));
    await addGoogleAccount(h, oldAuthUserId);
    const [unusedReset, before] = await Promise.all([
      resetToken(h, TYPO),
      authAccountState(h, oldAuthUserId),
    ]);
    expect(before.accounts).toHaveLength(2);
    expect(before.sessions.length).toBeGreaterThan(0);
    await save(h, RIGHT, staffId);

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(false);
    const after = await authAccountState(h, oldAuthUserId);
    expect(after.accounts).toEqual([]);
    expect(after.sessions).toEqual([]);
    expect(after.verifications).toEqual([]);
    expect(
      (
        await post(h, "/reset-password", {
          newPassword: "taken-1234",
          token: unusedReset,
        })
      ).status
    ).toBe(400);
  });

  test("leaves an old account shared with another staff record untouched", async () => {
    const h = await harness();
    const signUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", signUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await save(h, TYPO);
    await finishSetup(h, TYPO, "old-password-1");
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const oldAuthUserId = String(await linkedAccount(h, staffId));
    await addGoogleAccount(h, oldAuthUserId);
    const before = await authAccountState(h, oldAuthUserId);
    await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: oldAuthUserId,
        createdAt: Date.now(),
        email: "shared@citius.test",
        emailNormalized: "shared@citius.test",
        name: "Shared Holder",
        roles: ["Sales"],
        updatedAt: Date.now(),
      })
    );
    await save(h, RIGHT, staffId);

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const after = await authAccountState(h, oldAuthUserId);
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.sessions.length).toBeGreaterThanOrEqual(before.sessions.length);
  });

  test("leaves an active customer's old account untouched", async () => {
    const h = await harness();
    const customerSignUp = { email: TYPO, name: "Customer", password: "customer-pass-1" };
    expect((await post(h, "/sign-up/email", customerSignUp)).status).toBe(200);
    const customerAuthUserId = await authUserId(h, TYPO);
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "_id", value: customerAuthUserId }],
      },
    });
    expect(await canSignIn(h, TYPO, "customer-pass-1")).toBe(true);
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    await addGoogleAccount(h, customerAuthUserId);
    await h.t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: customerAuthUserId,
        capabilities: ["view_confirmed_trip"],
        createdAt: Date.now(),
        role: "traveller",
        source: "trip_invite",
        updatedAt: Date.now(),
      })
    );
    const before = await authAccountState(h, customerAuthUserId);
    const rightSignUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", rightSignUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: customerAuthUserId,
        createdAt: Date.now(),
        email: RIGHT,
        emailNormalized: RIGHT,
        name: "Priya",
        pendingPasswordSetup: true,
        roles: ["Sales"],
        updatedAt: Date.now(),
      })
    );

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "customer-pass-1")).toBe(true);
    const after = await authAccountState(h, customerAuthUserId);
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.sessions.length).toBeGreaterThanOrEqual(before.sessions.length);
    expect(
      await h.t.run((ctx) =>
        ctx.db
          .query("customerJourneyEntitlements")
          .withIndex("by_authUserId_createdAt", (q) => q.eq("authUserId", customerAuthUserId))
          .first()
      )
    ).not.toBeNull();
  });

  test("leaves an active customer's canonical sign-in account and profile untouched", async () => {
    const h = await harness();
    const customerSignUp = { email: TYPO, name: "Customer", password: "customer-pass-1" };
    expect((await post(h, "/sign-up/email", customerSignUp)).status).toBe(200);
    const customerAuthUserId = await authUserId(h, TYPO);
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "_id", value: customerAuthUserId }],
      },
    });
    expect(await canSignIn(h, TYPO, "customer-pass-1")).toBe(true);
    await h.t.finishAllScheduledFunctions(vi.runAllTimers);
    await addGoogleAccount(h, customerAuthUserId);
    const canonicalCustomerAuthUserId = `${ISSUER}|${customerAuthUserId}`;
    const customer = h.t.withIdentity({
      email: TYPO,
      issuer: ISSUER,
      name: "Customer",
      subject: customerAuthUserId,
      tokenIdentifier: canonicalCustomerAuthUserId,
    });
    const updated = await customer.mutation(api.userProfiles.updateMyProfile, {
      name: "Customer",
      phoneNumber: "+91 98765 43210",
    });
    expect(updated.phoneNumber).toBe("+91 98765 43210");
    await h.t.run((ctx) =>
      ctx.db.insert("customerJourneyEntitlements", {
        authUserId: canonicalCustomerAuthUserId,
        capabilities: ["view_confirmed_trip"],
        createdAt: Date.now(),
        role: "traveller",
        source: "trip_invite",
        updatedAt: Date.now(),
      })
    );
    await resetToken(h, TYPO);
    const before = await authAccountState(h, customerAuthUserId);
    expect(before.accounts).toHaveLength(2);
    expect(before.sessions.length).toBeGreaterThan(0);
    expect(before.verifications.length).toBeGreaterThan(0);
    const rightSignUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", rightSignUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const staffId = await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: customerAuthUserId,
        createdAt: Date.now(),
        email: RIGHT,
        emailNormalized: RIGHT,
        name: "Priya",
        pendingPasswordSetup: true,
        roles: ["Sales"],
        updatedAt: Date.now(),
      })
    );

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "customer-pass-1")).toBe(true);
    const after = await authAccountState(h, customerAuthUserId);
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.sessions.length).toBeGreaterThanOrEqual(before.sessions.length);
    expect(after.verifications).toHaveLength(before.verifications.length);
    const profile = await h.t.run((ctx) =>
      ctx.db
        .query("userProfiles")
        .withIndex("by_emailNormalized", (q) => q.eq("emailNormalized", TYPO))
        .unique()
    );
    expect(profile?.phoneNumber).toBe("+91 98765 43210");
  });

  test("leaves an old account held by another staff record under its canonical id untouched", async () => {
    const h = await harness();
    const rightSignUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", rightSignUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const oldSignUp = { email: TYPO, name: "Priya", password: "old-password-1" };
    expect((await post(h, "/sign-up/email", oldSignUp)).status).toBe(200);
    const oldAuthUserId = await authUserId(h, TYPO);
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "_id", value: oldAuthUserId }],
      },
    });
    const staffId = await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: oldAuthUserId,
        createdAt: Date.now(),
        email: TYPO,
        emailNormalized: TYPO,
        name: "Priya",
        roles: ["Sales"],
        updatedAt: Date.now(),
      })
    );
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const canonicalOldAuthUserId = `${ISSUER}|${oldAuthUserId}`;
    await addGoogleAccount(h, oldAuthUserId);
    await resetToken(h, TYPO);
    const before = await authAccountState(h, oldAuthUserId);
    expect(before.accounts).toHaveLength(2);
    expect(before.sessions.length).toBeGreaterThan(0);
    expect(before.verifications.length).toBeGreaterThan(0);
    const now = Date.now();
    await h.t.run(async (ctx) => {
      await ctx.db.insert("authIdentityLinks", {
        canonicalAuthUserId: canonicalOldAuthUserId,
        createdAt: now,
        legacyAuthUserId: oldAuthUserId,
        status: "linked",
        updatedAt: now,
      });
      await ctx.db.insert("staffUsers", {
        active: true,
        authUserId: canonicalOldAuthUserId,
        createdAt: now,
        email: "canonical.holder@citius.test",
        emailNormalized: "canonical.holder@citius.test",
        name: "Canonical Holder",
        roles: ["Sales"],
        updatedAt: now,
      });
    });
    await save(h, RIGHT, staffId);

    const sent = await pressSendSetup(h, staffId);

    expect(sent.step).toBe("verification_sent");
    expect(await linkedAccount(h, staffId)).toBe(rightAuthUserId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const after = await authAccountState(h, oldAuthUserId);
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.sessions.length).toBeGreaterThanOrEqual(before.sessions.length);
    expect(after.verifications).toHaveLength(before.verifications.length);
  });

  test("refuses a corrected address owned by another staff record without scrubbing the old sign-in", async () => {
    const h = await harness();
    const rightSignUp = { email: RIGHT, name: "Someone", password: "chosen-before-1" };
    expect((await post(h, "/sign-up/email", rightSignUp)).status).toBe(200);
    const rightAuthUserId = await authUserId(h, RIGHT);
    const otherEmail = "other@citius.test";
    const now = Date.now();
    await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: rightAuthUserId,
        createdAt: now,
        email: otherEmail,
        emailNormalized: otherEmail,
        name: "Staff B",
        roles: ["Sales"],
        updatedAt: now,
      })
    );
    const oldSignUp = { email: TYPO, name: "Priya", password: "old-password-1" };
    expect((await post(h, "/sign-up/email", oldSignUp)).status).toBe(200);
    const oldAuthUserId = await authUserId(h, TYPO);
    await h.t.mutation(components.betterAuth.adapter.updateOne, {
      input: {
        model: "user",
        update: { emailVerified: true },
        where: [{ field: "_id", value: oldAuthUserId }],
      },
    });
    const staffId = await h.t.run((ctx) =>
      ctx.db.insert("staffUsers", {
        active: true,
        authUserId: oldAuthUserId,
        createdAt: Date.now(),
        email: TYPO,
        emailNormalized: TYPO,
        name: "Priya",
        roles: ["Sales"],
        updatedAt: Date.now(),
      })
    );
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    await addGoogleAccount(h, oldAuthUserId);
    await resetToken(h, TYPO);
    const before = await authAccountState(h, oldAuthUserId);
    expect(before.accounts).toHaveLength(2);
    expect(before.sessions.length).toBeGreaterThan(0);
    expect(before.verifications.length).toBeGreaterThan(0);
    await save(h, RIGHT, staffId);
    mailedTo = [];

    await expect(pressSendSetup(h, staffId)).rejects.toThrow(
      "This email's sign-in account belongs to another staff record"
    );

    expect(mailedTo).toEqual([]);
    expect(await linkedAccount(h, staffId)).toBe(oldAuthUserId);
    expect(await canSignIn(h, TYPO, "old-password-1")).toBe(true);
    const after = await authAccountState(h, oldAuthUserId);
    expect(after.accounts).toHaveLength(before.accounts.length);
    expect(after.sessions.length).toBeGreaterThanOrEqual(before.sessions.length);
    expect(after.verifications).toHaveLength(before.verifications.length);
  });
});
