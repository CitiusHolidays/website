import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { actor, addTraveller, NOW, harness as plainHarness, seed } from "./crm/appTrip.fixture";
import { NOTIFICATION_MAX_WAIT_MS } from "./crm/notificationEmailOutbox";
import { sendCustomerMessage } from "./lib/customerMessages";
import { hashTripInviteToken } from "./lib/customerTripInvites";
import schema from "./schema";

/**
 * Invite emails through the real command, outbox, dispatcher and claim. Every provider request is
 * caught by a stubbed fetch: nothing leaves the test. Synthetic people and .test addresses only.
 */

const dispatch = makeFunctionReference<"action", { jobId: Id<"notificationEmailOutbox"> }, null>(
  "crm/notificationEmails:dispatchNotificationEmail"
);
const LINK = /https?:\/\/\S+\/app\/invite#token=([A-Za-z0-9_-]{43})/;
const CONTROL = "email.customer_trip_invite";

type Harness = ReturnType<typeof plainHarness>;
interface Sent {
  html: string;
  key: string;
  subject: string;
  text: string;
  to: string[];
}

function harness() {
  const t = plainHarness();
  rateLimiterTest.register(t, "rateLimiter");
  return t;
}

/**
 * Answers each request with the next status; 200 once they run out. "timeout": no answer at all.
 * "unreadable": a 200 without the email's id.
 */
function catchEmails(...statuses: (number | "timeout" | "unreadable")[]) {
  const sent: Sent[] = [];
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    if (url !== "https://api.resend.com/emails") {
      throw new Error(`Unexpected request to ${url}`);
    }
    sent.push({
      ...JSON.parse(String(init.body)),
      key: new Headers(init.headers).get("Idempotency-Key") ?? "",
    });
    const status = statuses.shift() ?? 200;
    if (status === "timeout") {
      return Promise.reject(new DOMException("timed out", "TimeoutError"));
    }
    if (status === "unreadable") {
      return Promise.resolve(Response.json({}));
    }
    return Promise.resolve(
      Response.json(status === 200 ? { id: `resend-${sent.length}` } : { name: "refused" }, {
        status,
      })
    );
  });
  return sent;
}

async function jobs(t: Harness) {
  return await t.run((ctx) => ctx.db.query("notificationEmailOutbox").collect());
}

/** One turn for every waiting email, past the provider pacing and any retry delay. */
async function dispatchAll(t: Harness) {
  for (const job of await jobs(t)) {
    vi.setSystemTime(Date.now() + 60_000);
    await t.action(dispatch, { jobId: job._id });
  }
}

async function pause(t: Harness) {
  await t.run(async (ctx) => {
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic activation",
      revision: 1,
    });
  });
}

async function trip(options?: { pilot?: boolean }) {
  const t = harness();
  const seeded = await seed(t, options);
  const { jobCardId } = seeded;
  const meera = await addTraveller(t, jobCardId, {
    email: "meera@day-plans.test",
    fullName: "Meera Nair",
  });
  const ops = actor(t, "ops-head");
  const press = (clientSendId: string, travellerIds: string[] | undefined, count: number) =>
    ops.mutation(api.customerTripInviteEmails.send, {
      clientSendId,
      expectedRecipientCount: count,
      jobCardId,
      travellerIds,
    });
  const rowOf = async (travellerId: Id<"travellers">) => {
    const list = await ops.query(api.customerTripInvites.listForJobCard, {
      jobCardId,
      referenceNow: Date.now(),
    });
    return list.rows.find((row) => row.travellerId === travellerId);
  };
  return { ...seeded, meera, ops, press, rowOf, t };
}

const tokenIn = (email: Sent | undefined) => LINK.exec(email?.text ?? "")?.[1] ?? "";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("BETTER_AUTH_SECRET", "auth-secret-for-tests");
  vi.stubEnv("RESEND_API_KEY", "test-only");
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("who gets an invite email", () => {
  test("the preview counts them and says why the others do not", async () => {
    const { jobCardId, ops, t, travellerOf } = await trip();
    await Promise.all([
      addTraveller(t, jobCardId, { fullName: "No Email" }),
      addTraveller(t, jobCardId, { email: "not an address", fullName: "Bad Email" }),
      addTraveller(t, jobCardId, { email: "c@day-plans.test", fullName: "Child", isMinor: true }),
      addTraveller(t, jobCardId, {
        email: "u@day-plans.test",
        fullName: "Unknown Age",
        isMinor: undefined,
      }),
      addTraveller(t, jobCardId, {
        cancellation: true,
        email: "x@day-plans.test",
        fullName: "Cancelled",
      }),
      addTraveller(t, jobCardId, {
        email: "d@day-plans.test",
        fullName: "Dropped",
        lastMinuteDrop: true,
      }),
    ]);
    const preview = await ops.query(api.customerTripInviteEmails.preview, { jobCardId });
    expect(preview.recipientCount).toBe(1);
    expect(preview.paused).toBe(false);
    expect(preview.skipped.map((row) => [row.fullName, row.reason])).toEqual([
      ["asha", "already_in_app"],
      ["Bad Email", "email_not_valid"],
      ["Cancelled", "cancelled"],
      ["Child", "minor"],
      ["Dropped", "cancelled"],
      ["No Email", "no_email"],
      ["ravi", "already_in_app"],
      ["Unknown Age", "age_not_recorded"],
    ]);
    const chosen = await ops.query(api.customerTripInviteEmails.preview, {
      jobCardId,
      travellerIds: [travellerOf.asha],
    });
    expect(chosen).toMatchObject({ recipientCount: 0, skipped: [{ reason: "already_in_app" }] });
  });

  test("a number without its country code is only a note", async () => {
    const { jobCardId, meera, ops, t } = await trip();
    await Promise.all([
      t.run((ctx) => ctx.db.patch("travellers", meera, { contactNo: "99999 00001" })),
      addTraveller(t, jobCardId, { contactNo: "+91 99999 00002", fullName: "With Code" }),
      addTraveller(t, jobCardId, { contactNo: "9999900003", fullName: "Child", isMinor: true }),
    ]);
    const preview = await ops.query(api.customerTripInviteEmails.preview, { jobCardId });
    expect(preview.recipientCount).toBe(1);
    expect(preview.phoneWithoutCountryCode).toEqual([
      { fullName: "Meera Nair", travellerId: meera },
    ]);
    expect(await t.run((ctx) => ctx.db.get("travellers", meera))).toMatchObject({
      contactNo: "99999 00001",
    });
  });

  test("sales, tour managers and customers are refused, and so is a trip not open in the app", async () => {
    const { jobCardId, t } = await trip();
    const args = { clientSendId: "s1", expectedRecipientCount: 1, jobCardId };
    for (const key of ["sales", "tm", "asha"] as const) {
      await expect(
        actor(t, key).query(api.customerTripInviteEmails.preview, { jobCardId })
      ).rejects.toThrow();
      await expect(
        actor(t, key).mutation(api.customerTripInviteEmails.send, args)
      ).rejects.toThrow();
    }
    expect(await jobs(t)).toHaveLength(0);
    const closed = await trip({ pilot: false });
    await expect(closed.press("s1", undefined, 1)).rejects.toThrow("APP_PILOT_OFF");
  });
});

describe("sending", () => {
  test("emails the link, shows it sent, then shows that they opened the app", async () => {
    const { meera, press, rowOf, t, travellerOf, tripOf } = await trip();
    // Asha's account is free again, so it can accept an invite in this test.
    await t.run(async (ctx) => {
      await ctx.db.patch("customerJourneyEntitlements", tripOf.asha, { revokedAt: NOW });
      await ctx.db.patch("travellers", travellerOf.asha, { email: "Asha@day-plans.test" });
    });
    const sent = catchEmails();
    expect(await press("s1", undefined, 2)).toEqual({ channel: "email", recipientCount: 2 });
    expect(await rowOf(travellerOf.asha)).toMatchObject({
      appAccess: "invited",
      delivery: { channel: "email", failure: null, status: "sending" },
      invite: { channel: "email" },
    });
    await dispatchAll(t);
    expect(sent.flatMap((email) => email.to).sort()).toEqual([
      "asha@day-plans.test",
      "meera@day-plans.test",
    ]);
    const toAsha = sent.find((email) => email.to[0] === "asha@day-plans.test");
    expect(toAsha?.subject).toBe("Your Srinagar trip is in the app");
    expect(toAsha?.text).not.toContain("Meera");
    // Asha travels in B01, which starts a day after the trip.
    expect(toAsha?.text.replace(/\s+/g, " ")).toContain("10 Dec 2026 – 12 Dec 2026");
    expect(await rowOf(travellerOf.asha)).toMatchObject({ delivery: { status: "sent" } });

    await actor(t, "asha").mutation(api.customerApp.claimInvite, { token: tokenIn(toAsha) });
    expect(await rowOf(travellerOf.asha)).toMatchObject({
      appAccess: "joined",
      delivery: { status: "sent" },
    });
    expect(await rowOf(meera)).toMatchObject({ appAccess: "invited" });
  });

  test("the plain link is in no table, scheduled step, activity line or log at any stage", async () => {
    const { press, t } = await trip();
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined)
    );
    const everythingStored = async () => {
      const tables = await t.run(async (ctx) => {
        // SAFETY: these are the schema's own table names.
        const names = Object.keys(schema.tables) as TableNames[];
        const rows = await Promise.all(names.map((name) => ctx.db.query(name).collect()));
        return [...rows, await ctx.db.system.query("_scheduled_functions").collect()];
      });
      return JSON.stringify([tables, logs.map((log) => log.mock.calls)]);
    };
    const sent = catchEmails(503, 200);
    await press("s1", undefined, 1);
    const stages = [await everythingStored()];
    await dispatchAll(t);
    // The first attempt failed: the message is kept, word for word, for the retry.
    const [waiting] = await jobs(t);
    expect(waiting).toMatchObject({ status: "pending" });
    expect(waiting?.message?.html).toContain("/app/invite#token=ADDED-WHEN-SENT");
    stages.push(await everythingStored());
    await dispatchAll(t);
    stages.push(await everythingStored());
    expect(await jobs(t)).toMatchObject([{ status: "accepted" }]);

    // Both attempts carried the same working link and the same key, so it arrives once.
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    const token = tokenIn(sent[0]);
    const hash = await hashTripInviteToken(token);
    expect(token).toHaveLength(43);
    for (const stage of stages) {
      expect(stage).toContain(hash);
      expect(stage).not.toContain(token);
    }
  });

  test("a double press sends once", async () => {
    const { meera, press, t, travellerOf } = await trip();
    const sent = catchEmails();
    const results = await Promise.all([press("s1", [meera], 1), press("s1", [meera], 1)]);
    expect(results.map((result) => result.recipientCount)).toEqual([1, 1]);
    await dispatchAll(t);
    expect(await press("s1", [meera], 1)).toMatchObject({ recipientCount: 1 });
    await dispatchAll(t);
    expect(sent).toHaveLength(1);
    await expect(press("s1", [travellerOf.asha], 0)).rejects.toThrow("already used");
  });

  test("nothing is sent when the confirmed count changed, or nobody is left", async () => {
    const { jobCardId, press, t, travellerOf } = await trip();
    await addTraveller(t, jobCardId, { email: "new@day-plans.test", fullName: "New" });
    await expect(press("s1", undefined, 1)).rejects.toThrow("would now go to 2");
    await expect(press("s2", [travellerOf.asha], 0)).rejects.toThrow("Nobody");
    expect(await jobs(t)).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("customerTripInvites").collect())).toHaveLength(0);
  });

  test("sending again ends the earlier link, and an earlier email still waiting is not sent", async () => {
    const { meera, press, t } = await trip();
    const sent = catchEmails();
    await press("s1", [meera], 1);
    await dispatchAll(t);
    await press("s2", [meera], 1);
    await press("s3", [meera], 1);
    await dispatchAll(t);
    expect(sent).toHaveLength(2);
    const statusOf = async (email: Sent | undefined) =>
      (await t.query(api.customerApp.previewInvite, { referenceNow: NOW, token: tokenIn(email) }))
        .status;
    expect(await Promise.all(sent.map(statusOf))).toEqual(["expired", "valid"]);
  });

  test("two travellers with one address each get their own link", async () => {
    const { jobCardId, press, t } = await trip();
    await addTraveller(t, jobCardId, { email: "meera@day-plans.test", fullName: "Kiran Nair" });
    const sent = catchEmails();
    await press("s1", undefined, 2);
    await dispatchAll(t);
    expect(sent.map((email) => email.to)).toEqual([
      ["meera@day-plans.test"],
      ["meera@day-plans.test"],
    ]);
    expect(new Set(sent.map(tokenIn)).size).toBe(2);
  });
});

describe("when an email does not go out", () => {
  test("an email that could not leave for a day is dropped, and the row says so", async () => {
    const { meera, press, rowOf, t } = await trip();
    const sent = catchEmails();
    await press("s1", [meera], 1);
    vi.setSystemTime(Date.now() + NOTIFICATION_MAX_WAIT_MS);
    await dispatchAll(t);
    expect(sent).toHaveLength(0);
    expect(await rowOf(meera)).toMatchObject({
      delivery: { failure: "waited_too_long", status: "failed" },
    });
  });

  test("a refused email shows as failed and can be sent again", async () => {
    const { meera, press, rowOf, t } = await trip();
    const sent = catchEmails(422);
    await press("s1", [meera], 1);
    await dispatchAll(t);
    expect(await rowOf(meera)).toMatchObject({
      delivery: { failure: "not_accepted", status: "failed" },
    });
    await press("s2", [meera], 1);
    await dispatchAll(t);
    expect(sent).toHaveLength(2);
    expect(tokenIn(sent[1])).not.toBe(tokenIn(sent[0]));
    expect(await rowOf(meera)).toMatchObject({ delivery: { failure: null, status: "sent" } });
  });

  test("no answer from the email service says it may have arrived", async () => {
    const { meera, press, rowOf, t } = await trip();
    const sent = catchEmails(503, 503, 503, 503);
    await press("s1", [meera], 1);
    for (let turn = 0; turn < 5; turn += 1) {
      await dispatchAll(t);
    }
    expect(sent).toHaveLength(4);
    expect(await rowOf(meera)).toMatchObject({
      delivery: { failure: "may_have_arrived", status: "failed" },
    });
  });

  const laterEnds = {
    "address corrected": ({ meera, ops }: Awaited<ReturnType<typeof trip>>) =>
      ops.mutation(api.crm.travellers.update, {
        email: "right@day-plans.test",
        travellerId: meera,
      }),
    "emails paused": ({ t }: Awaited<ReturnType<typeof trip>>) => pause(t),
    "retry refused": () => Promise.resolve(),
  };

  test.each(
    (["timeout", "unreadable", 503] as const).flatMap((unclear) =>
      (["address corrected", "emails paused", "retry refused"] as const).map(
        (end) => [unclear, end] as const
      )
    )
  )("after an unclear answer (%s), then %s, it may still have arrived", async (unclear, end) => {
    const seeded = await trip();
    catchEmails(unclear, 422);
    await seeded.press("s1", [seeded.meera], 1);
    await dispatchAll(seeded.t);
    expect(await seeded.rowOf(seeded.meera)).toMatchObject({ delivery: { status: "sending" } });
    await laterEnds[end](seeded);
    await dispatchAll(seeded.t);
    expect(await seeded.rowOf(seeded.meera)).toMatchObject({
      delivery: { failure: "may_have_arrived", status: "failed" },
    });
  });

  test("an attempt that never reported back may have arrived; one that was turned away did not", async () => {
    const lost = await trip();
    catchEmails();
    await lost.press("s1", [lost.meera], 1);
    const [{ _id: jobId }] = await jobs(lost.t);
    vi.setSystemTime(Date.now() + 60_000);
    const { claimNotificationEmail, freezeNotificationEmail } =
      internal.crm.notificationEmailOutbox;
    await lost.t.mutation(claimNotificationEmail, { jobId });
    await lost.t.mutation(freezeNotificationEmail, {
      attempt: 1,
      jobId,
      message: { from: "a@day-plans.test", html: "-", subject: "-", text: "-" },
    });
    await pause(lost.t);
    await dispatchAll(lost.t);
    expect(await lost.rowOf(lost.meera)).toMatchObject({
      delivery: { failure: "may_have_arrived", status: "failed" },
    });

    const turnedAway = await trip();
    catchEmails(429);
    await turnedAway.press("s1", [turnedAway.meera], 1);
    await dispatchAll(turnedAway.t);
    await pause(turnedAway.t);
    await dispatchAll(turnedAway.t);
    expect(await turnedAway.rowOf(turnedAway.meera)).toMatchObject({
      delivery: { failure: "paused", status: "failed" },
    });
  });

  test("with the control off, pressing send changes nothing", async () => {
    const { jobCardId, meera, ops, press, t } = await trip();
    await pause(t);
    expect(await ops.query(api.customerTripInviteEmails.preview, { jobCardId })).toMatchObject({
      paused: true,
    });
    await expect(press("s1", [meera], 1)).rejects.toThrow("switched off");
    expect(await jobs(t)).toHaveLength(0);
  });

  test("turning the control off stops emails already waiting", async () => {
    const { meera, press, rowOf, t } = await trip();
    const sent = catchEmails();
    await press("s1", [meera], 1);
    await pause(t);
    await dispatchAll(t);
    expect(sent).toHaveLength(0);
    expect(await rowOf(meera)).toMatchObject({ delivery: { failure: "paused", status: "failed" } });
    const states = await t.run((ctx) =>
      ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", CONTROL))
        .collect()
    );
    // Off is the default on a live site until an Admin turns it on.
    expect(states).toHaveLength(0);
  });

  test.each<[string, Partial<Doc<"travellers">>]>([
    ["cancelled", { cancellation: true }],
    ["found to be a minor", { isMinor: true }],
    ["given another address", { email: "other@day-plans.test" }],
  ])("a waiting email is dropped when the traveller is %s", async (_why, change) => {
    const { meera, press, t } = await trip();
    const sent = catchEmails();
    await press("s1", [meera], 1);
    await t.run((ctx) => ctx.db.patch("travellers", meera, change));
    await dispatchAll(t);
    expect(sent).toHaveLength(0);
    expect(await jobs(t)).toMatchObject([
      { failureCode: "invite_no_longer_valid", status: "skipped" },
    ]);
  });

  test("phone channels answer that they are not set up and queue nothing", async () => {
    const { meera, press, t } = await trip();
    catchEmails();
    await press("s1", [meera], 1);
    const answers = await t.run(async (ctx) => {
      const invite = await ctx.db.query("customerTripInvites").first();
      if (!invite) {
        throw new Error("No invite");
      }
      return await Promise.all(
        (["whatsapp", "rcs", "sms"] as const).map((channel) =>
          sendCustomerMessage(ctx, {
            channel,
            template: "trip_invite",
            to: "+919999900001",
            variables: { inviteId: invite._id },
          })
        )
      );
    });
    expect(answers.map((answer) => answer.status)).toEqual([
      "not_set_up",
      "not_set_up",
      "not_set_up",
    ]);
    expect(await jobs(t)).toHaveLength(1);
  });
});

describe("when a traveller's email changes", () => {
  const claim = (t: Harness, token: string) =>
    t
      .withIdentity({
        email: "stranger@example.test",
        issuer: "https://day-plans.test",
        subject: "stranger",
        tokenIdentifier: "https://day-plans.test|stranger",
      })
      .mutation(api.customerApp.claimInvite, { token });

  async function emailed() {
    const seeded = await trip();
    const sent = catchEmails();
    await seeded.press("s1", [seeded.meera], 1);
    await dispatchAll(seeded.t);
    const save = (email: string) =>
      seeded.ops.mutation(api.crm.travellers.update, { email, travellerId: seeded.meera });
    return { ...seeded, save, token: tokenIn(sent[0]) };
  }

  test.each([
    ["corrected", "right@day-plans.test"],
    ["removed", ""],
  ])("the link at the old address dies when it is %s", async (_how, email) => {
    const { meera, rowOf, save, t, token } = await emailed();
    await save(email);
    expect(await rowOf(meera)).toMatchObject({ appAccess: "none", invite: { status: "revoked" } });
    await expect(claim(t, token)).rejects.toThrow("TRIP_INVITE_INVALID");
  });

  test("capitals and spaces are the same address, and other edits leave the link alone", async () => {
    const { meera, ops, rowOf, save, t, token } = await emailed();
    await save("  MEERA@Day-Plans.test ");
    await ops.mutation(api.crm.travellers.update, { surname: "Nair", travellerId: meera });
    expect(await rowOf(meera)).toMatchObject({ invite: { status: "pending" } });
    await expect(claim(t, token)).resolves.toMatchObject({ tripId: expect.any(String) });
    // Used now: a later correction is no reason to end their access.
    await save("right@day-plans.test");
    expect(await rowOf(meera)).toMatchObject({
      appAccess: "joined",
      invite: { status: "claimed" },
    });
  });

  test("a first address leaves a link staff handed over alone", async () => {
    const { jobCardId, ops, rowOf, t } = await trip();
    const zoya = await addTraveller(t, jobCardId, { fullName: "Zoya" });
    await ops.mutation(api.customerTripInvites.createInvites, {
      channel: "link",
      invites: [{ tokenHash: await hashTripInviteToken("A".repeat(43)), travellerId: zoya }],
      jobCardId,
    });
    await ops.mutation(api.crm.travellers.update, {
      email: "zoya@day-plans.test",
      travellerId: zoya,
    });
    expect(await rowOf(zoya)).toMatchObject({ invite: { status: "pending" } });
  });
});
