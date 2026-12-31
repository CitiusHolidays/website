import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type FakeSent,
  fakeSent,
  SENT_TEST_SECRET,
  type SentAnswer,
  type SentTestEvent,
  sentContactEvent,
  sentMessageEvent,
  sentWebhookRequest,
} from "../test-helpers/fakeSent";
import { forRandomCases } from "../test-helpers/randomCases";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import { actor, addTraveller, NOW, harness as plainHarness, seed } from "./crm/appTrip.fixture";
import schema from "./schema";

/**
 * Invites to phones through the real command, outbox, sender and webhook route, against a fake Sent.
 * Synthetic people and numbers only; nothing leaves the test.
 */

const dispatch = makeFunctionReference<"action", { messageId: Id<"customerPhoneMessages"> }, null>(
  "customerPhoneMessageActions:dispatch"
);
const PHONE = "+919999900001";
const DAY_MS = 86_400_000;
type Harness = ReturnType<typeof plainHarness>;

const SETTINGS = {
  BETTER_AUTH_SECRET: "auth-secret-for-tests",
  RESEND_API_KEY: "test-only",
  SENT_DM_API_KEY: "sent-key-for-tests",
  SENT_TRIP_INVITE_TEMPLATE: "trip_invite",
  SENT_WEBHOOK_SECRET: SENT_TEST_SECRET,
};

let sent: FakeSent;
let emails: { text: string; to: string[] }[];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(SETTINGS)) {
    vi.stubEnv(name, value);
  }
  connect();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function connect() {
  sent = fakeSent();
  emails = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://api.resend.com/emails") {
      emails.push(JSON.parse(String(init.body)));
      return Response.json({ id: `resend-${emails.length}` });
    }
    const reply = await sent.answer(url, init);
    if (!reply) {
      throw new Error("Unexpected request");
    }
    return reply;
  });
}

async function switchPhones(t: Harness, state: "disabled" | "enabled") {
  await t.run(async (ctx) => {
    const active = await ctx.db.query("operationalControlPlaneState").first();
    if (!active) {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: NOW,
        activatedBy: "synthetic",
        activatedByName: "Synthetic",
        key: "global",
        reason: "Synthetic activation",
        revision: 1,
      });
    }
    for (const [key, next] of [
      ["messages.customer_phone", state],
      ["email.customer_trip_invite", "enabled"],
    ] as const) {
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();
      if (row) {
        await ctx.db.patch("operationalControlStates", row._id, { state: next });
      } else {
        await ctx.db.insert("operationalControlStates", {
          key,
          reason: "Synthetic",
          revision: 1,
          state: next,
          updatedAt: NOW,
          updatedBy: "synthetic",
          updatedByName: "Synthetic",
        });
      }
    }
  });
}

/** Everything due within `ms`, in the order it falls due. */
async function pass(t: Harness, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    vi.advanceTimersByTime(Math.min(1000, end - Date.now()));
    await t.finishInProgressScheduledFunctions();
  }
}

async function trip({
  agreed = true,
  channel = "whatsapp",
  phone = PHONE,
  switchedOn = true,
  email = "meera@day-plans.test",
}: {
  agreed?: boolean;
  channel?: "rcs" | "whatsapp";
  email?: string;
  phone?: string;
  switchedOn?: boolean;
} = {}) {
  const t = plainHarness();
  rateLimiterTest.register(t, "rateLimiter");
  const seeded = await seed(t);
  const { jobCardId } = seeded;
  const meera = await addTraveller(t, jobCardId, {
    contactNo: phone,
    email,
    fullName: "Meera Nair",
  });
  if (switchedOn) {
    await switchPhones(t, "enabled");
  }
  const agree = (on = channel) =>
    t.mutation(internal.customerPhoneContacts.recordAgreement, {
      channel: on,
      phone,
      place: "traveller_form",
      wording: "2026-12-30",
    });
  if (agreed) {
    await agree();
    // An agreement and a stop in the same instant count as a stop.
    vi.setSystemTime(Date.now() + 1000);
  }
  const ops = actor(t, "ops-head");
  const press = (clientSendId: string, count = 1) =>
    ops.mutation(api.customerTripInviteEmails.send, {
      clientSendId,
      expectedRecipientCount: count,
      jobCardId,
      travellerIds: [meera],
    });
  const row = async () => {
    const list = await ops.query(api.customerTripInvites.listForJobCard, {
      jobCardId,
      referenceNow: Date.now(),
    });
    return list.rows.find((one) => one.travellerId === meera);
  };
  const stored = () => t.run((ctx) => ctx.db.query("customerPhoneMessages").collect());
  const stop = () =>
    t.mutation(internal.customerPhoneContacts.recordStop, {
      phone,
      place: "staff",
      wording: "2026-12-30",
    });
  const webhook = async (event: SentTestEvent, id: string = crypto.randomUUID()) =>
    (await t.fetch("/sent/webhook", await sentWebhookRequest(event, { id }))).status;
  return { ...seeded, agree, meera, ops, press, row, stop, stored, t, webhook };
}

describe("where an invite goes", () => {
  test.each([
    ["India", "+91 99999 00001", "whatsapp"],
    ["the UK", "+44 20 7946 0018", "whatsapp"],
    ["Kazakhstan", "+7 701 555 0143", "whatsapp"],
    ["the US", "+1 202 555 0143", "rcs"],
    ["Canada", "+1 416 555 0143", "rcs"],
  ] as const)("%s, %s: %s only", async (_where, phone, channel) => {
    const { press, row, t } = await trip({ channel, phone });
    expect(await press("s1")).toEqual({ channel: "phone", recipientCount: 1 });
    expect(await row()).toMatchObject({
      delivery: { channel, failure: null, status: "sending" },
      invite: { channel },
    });
    await pass(t);
    expect(sent.requests).toHaveLength(1);
    expect(sent.requests[0]).toMatchObject({
      channel: [channel],
      to: [phone.replace(/[^+\d]/g, "")],
    });
    expect(emails).toHaveLength(0);
    expect(await row()).toMatchObject({ delivery: { failure: null, status: "sent" } });
  });

  test("the message carries a link that opens the trip, and Sent learns no surname", async () => {
    const { press, row, t, tripOf, travellerOf } = await trip();
    await t.run(async (ctx) => {
      await ctx.db.patch("customerJourneyEntitlements", tripOf.asha, { revokedAt: NOW });
      expect(await ctx.db.get("travellers", travellerOf.asha)).not.toBeNull();
    });
    await press("s1");
    await pass(t);
    const [{ parameters }] = sent.messages;
    expect(parameters).toEqual({
      first_name: "Meera",
      invite_code: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      trip: "Srinagar trip",
      until: "31 Dec 2026",
    });
    await actor(t, "asha").mutation(api.customerApp.claimInvite, {
      token: parameters.invite_code,
    });
    expect(await row()).toMatchObject({ appAccess: "joined" });
  });

  test.each([
    ["Cuba", "+53 5 1234567", "place_blocked"],
    ["Crimea", "+7 978 123 45 67", "place_blocked"],
    ["an unknown code", "+999 1234567", "country_unknown"],
    ["no country code", "99999 00001", "country_code_missing"],
  ])("%s gets no phone message, only the email", async (_where, phone, failure) => {
    const { press, t } = await trip({ agreed: false, phone });
    const { reachablePhone } = await import("./lib/customerPhoneOutbox");
    expect(await t.run((ctx) => reachablePhone(ctx, phone))).toEqual({ failure });
    expect(await press("s1")).toEqual({ channel: "email", recipientCount: 1 });
    await pass(t, 5000);
    expect(sent.requests).toHaveLength(0);
    expect(emails).toHaveLength(1);
  });

  test("no agreement, or one for the other channel, means the email", async () => {
    const { agree, press, stored, t } = await trip({ agreed: false });
    await agree("rcs");
    expect(await press("s1")).toMatchObject({ channel: "email" });
    await pass(t, 5000);
    expect(await stored()).toHaveLength(0);
    expect(emails).toHaveLength(1);
  });

  test("someone with a phone and no email can be invited too", async () => {
    const { jobCardId, meera, ops, press, t } = await trip({ email: "" });
    const ask = () =>
      ops.query(api.customerTripInviteEmails.preview, { jobCardId, travellerIds: [meera] });
    expect(await ask()).toMatchObject({ recipientCount: 1, skipped: [] });
    await press("s1");
    await pass(t);
    expect(sent.messages).toHaveLength(1);
    await switchPhones(t, "disabled");
    expect(await ask()).toMatchObject({ recipientCount: 0, skipped: [{ reason: "no_email" }] });
  });
});

test("a trip of 2,000 who all agreed can be asked about, and 200 invited at one press", async () => {
  const { jobCardId, ops, t } = await trip();
  const numberOf = (index: number) => `+9188${String(index).padStart(8, "0")}`;
  const ids: Id<"travellers">[] = [];
  for (let from = 0; from < 1990; from += 199) {
    const added = await t.run(async (ctx) => {
      const [model] = await ctx.db
        .query("travellers")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .order("desc")
        .take(1);
      const { _creationTime, _id, ...details } = model;
      const rows: Id<"travellers">[] = [];
      for (let index = from; index < from + 199; index += 1) {
        const contactNo = numberOf(index);
        rows.push(await ctx.db.insert("travellers", { ...details, contactNo, email: "" }));
        await ctx.db.insert("customerPhoneContacts", {
          agreedAt: { whatsapp: NOW },
          channel: "whatsapp",
          createdAt: NOW,
          phone: contactNo,
          updatedAt: NOW,
        });
      }
      return rows;
    });
    ids.push(...added);
  }
  const all = await ops.query(api.customerTripInviteEmails.preview, { jobCardId });
  expect(all.recipientCount).toBe(1991);
  expect(
    await ops.mutation(api.customerTripInviteEmails.send, {
      clientSendId: "s1",
      expectedRecipientCount: 200,
      jobCardId,
      travellerIds: ids.slice(0, 200),
    })
  ).toEqual({ channel: "phone", recipientCount: 200 });
}, 60_000);

describe("switched off", () => {
  test.each([
    ["the switch is off", {}],
    ["the key is missing", { SENT_DM_API_KEY: "" }],
    ["the template is missing", { SENT_TRIP_INVITE_TEMPLATE: "" }],
    ["the webhook secret is missing", { SENT_WEBHOOK_SECRET: "" }],
  ])("%s: the invite goes by email, as today", async (_why, settings) => {
    for (const [name, value] of Object.entries(settings)) {
      vi.stubEnv(name, value);
    }
    const { press, row, stored, t } = await trip({ switchedOn: Object.keys(settings).length > 0 });
    expect(await press("s1")).toEqual({ channel: "email", recipientCount: 1 });
    await pass(t, 5000);
    expect(sent.requests).toHaveLength(0);
    expect(await stored()).toHaveLength(0);
    expect(emails).toHaveLength(1);
    expect(await row()).toMatchObject({
      delivery: { channel: "email", failure: null, status: "sent" },
      invite: { channel: "email" },
    });
  });

  test("without a webhook secret there is no webhook", async () => {
    vi.stubEnv("SENT_WEBHOOK_SECRET", "");
    const { t } = await trip();
    expect((await t.fetch("/sent/webhook", { body: "{}", method: "POST" })).status).toBe(404);
  });

  test("turned off while one waits, it is not sent and staff read why", async () => {
    const { press, row, t } = await trip();
    await press("s1");
    await switchPhones(t, "disabled");
    await pass(t);
    expect(sent.requests).toHaveLength(0);
    expect(await row()).toMatchObject({ delivery: { failure: "paused", status: "failed" } });
  });

  test("in the sandbox nothing is delivered, and staff are not told it was", async () => {
    vi.stubEnv("SENT_SANDBOX", "true");
    const { press, row, t } = await trip();
    await press("s1");
    await pass(t);
    expect(sent.messages).toMatchObject([{ sandbox: true }]);
    expect(sent.contacts.size).toBe(0);
    expect(await row()).toMatchObject({ delivery: { failure: "not_set_up", status: "failed" } });
  });
});

describe("once and only once", () => {
  test("two workers at once, and one much later, send one message", async () => {
    const { press, stored, t } = await trip();
    await press("s1");
    const [{ _id: messageId }] = await stored();
    await Promise.all([t.action(dispatch, { messageId }), t.action(dispatch, { messageId })]);
    await pass(t, 180_000);
    await t.action(dispatch, { messageId });
    expect(sent.requests).toHaveLength(1);
  });

  test("a double press sends one", async () => {
    const { press, t } = await trip();
    expect(await Promise.all([press("s1"), press("s1")])).toEqual([
      { channel: "phone", recipientCount: 1 },
      { channel: "phone", recipientCount: 1 },
    ]);
    await pass(t);
    expect(sent.requests).toHaveLength(1);
  });

  test.each<SentAnswer>(["lost", "unreadable", { code: "INTERNAL_005", status: 503 }])(
    "no clear answer (%j): asked once, and marked for a look",
    async (answer) => {
      const { press, row, stored, t } = await trip();
      sent.answers.push(answer);
      await press("s1");
      await pass(t, 600_000);
      expect(sent.requests).toHaveLength(1);
      expect(await stored()).toMatchObject([{ status: "unclear" }]);
      expect(await row()).toMatchObject({
        delivery: { failure: "may_have_arrived", status: "failed" },
      });
    }
  );

  test("a worker that goes quiet leaves it unclear; its late receipt still counts", async () => {
    const { press, stored, t } = await trip();
    await press("s1");
    const [{ _id: messageId }] = await stored();
    const job = await t.mutation(internal.customerPhoneMessages.claim, { messageId });
    await pass(t, 180_000);
    expect(sent.requests).toHaveLength(0);
    expect(await stored()).toMatchObject([{ failureCode: "worker_went_quiet", status: "unclear" }]);
    await t.mutation(internal.customerPhoneMessages.complete, {
      attempt: job?.attempt ?? 0,
      messageId,
      outcome: { kind: "accepted", providerMessageId: "late-1" },
    });
    expect(await stored()).toMatchObject([{ providerMessageId: "late-1", status: "accepted" }]);
  });

  test("a refusal ends it with Sent's reason", async () => {
    const { press, row, stored, t } = await trip();
    sent.answers.push({ code: "BUSINESS_012", status: 400 });
    await press("s1");
    await pass(t, 600_000);
    expect(sent.requests).toHaveLength(1);
    expect(await stored()).toMatchObject([{ failureCode: "BUSINESS_012", status: "refused" }]);
    expect(await row()).toMatchObject({ delivery: { failure: "not_accepted", status: "failed" } });
  });

  test("too busy: tried again when Sent said, with the same key, four times at most", async () => {
    const { press, stored, t } = await trip();
    const busy: SentAnswer = { code: "BUSINESS_002", retryAfter: 30, status: 429 };
    sent.answers.push(busy);
    await press("s1");
    await pass(t, 28_000);
    expect(sent.requests).toHaveLength(1);
    await pass(t, 5000);
    expect(sent.requests).toHaveLength(2);
    expect(sent.requests[1]).toEqual(sent.requests[0]);
    expect(await stored()).toMatchObject([{ attempts: 2, status: "accepted" }]);

    connect();
    const always = await trip();
    sent.answers.push(busy, busy, busy, busy, busy);
    await always.press("s1");
    await pass(always.t, 600_000);
    expect(sent.requests).toHaveLength(4);
    expect(await always.stored()).toMatchObject([{ status: "refused" }]);
  });

  test("one nobody could try for a day is dropped", async () => {
    const { press, row, stored, t } = await trip();
    await press("s1");
    const [{ _id: messageId }] = await stored();
    vi.setSystemTime(Date.now() + DAY_MS);
    await t.action(dispatch, { messageId });
    expect(sent.requests).toHaveLength(0);
    expect(await row()).toMatchObject({ delivery: { failure: "waited_too_long" } });
  });
});

describe("when it does not arrive", () => {
  test("staff see it, nothing else is sent by itself, and the next press sends the email", async () => {
    const { press, row, t, webhook } = await trip();
    await press("s1");
    await pass(t);
    const [message] = sent.messages;
    const failure = sentMessageEvent(message.id, "FAILED", Date.now(), "DELIVERY_007");
    expect(await webhook(failure)).toBe(204);
    await pass(t, 600_000);
    expect(await row()).toMatchObject({
      delivery: { channel: "whatsapp", failure: "not_accepted", status: "failed" },
    });
    expect(sent.messages).toHaveLength(1);
    expect(emails).toHaveLength(0);

    expect(await press("s2")).toEqual({ channel: "email", recipientCount: 1 });
    await pass(t, 5000);
    expect(sent.messages).toHaveLength(1);
    expect(emails).toHaveLength(1);
    expect(await row()).toMatchObject({ delivery: { channel: "email", status: "sent" } });
  });

  test("while Sent tries another route it is still on its way", async () => {
    const { press, row, t, webhook } = await trip();
    await press("s1");
    await pass(t);
    const [{ id }] = sent.messages;
    const at = Date.now();
    await webhook(sentMessageEvent(id, "FAILED", at, "DELIVERY_005"));
    await webhook(sentMessageEvent(id, "ROUTED", at + 1000));
    expect(await row()).toMatchObject({ delivery: { failure: null, status: "sent" } });
    await webhook(sentMessageEvent(id, "DELIVERED", at + 2000));
    expect(await row()).toMatchObject({ delivery: { failure: null, status: "sent" } });
  });

  test("a changed number ends the link sent to the old one", async () => {
    const { meera, ops, press, row, t } = await trip();
    await press("s1");
    await pass(t);
    const save = (contactNo: string) =>
      ops.mutation(api.crm.travellers.update, { contactNo, travellerId: meera });
    await save("+91 99999-00001");
    expect(await row()).toMatchObject({ invite: { status: "pending" } });
    await save("+91 99999 00002");
    expect(await row()).toMatchObject({ invite: { status: "revoked" } });
  });
});

describe("the webhook", () => {
  async function delivered() {
    const seeded = await trip();
    await seeded.press("s1");
    await pass(seeded.t);
    const [{ id }] = sent.messages;
    return { ...seeded, id };
  }

  test("follows a message forward, and never back", async () => {
    const { id, stored, webhook } = await delivered();
    const at = Date.now();
    for (const [status, offset] of [
      ["DELIVERED", 3000],
      ["SENT", 2000],
      ["QUEUED", 0],
      ["FAILED", 1000],
    ] as const) {
      expect(await webhook(sentMessageEvent(id, status, at + offset))).toBe(204);
      expect(await stored()).toMatchObject([{ status: "delivered" }]);
    }
    await webhook(sentMessageEvent(id, "READ", at + 4000));
    expect(await stored()).toMatchObject([{ status: "read" }]);
  });

  test("forged, stale and unsigned reports change nothing, and neither does a replay", async () => {
    const { id, stored, t } = await delivered();
    const before = await stored();
    const event = sentMessageEvent(id, "DELIVERED", Date.now());
    const good = await sentWebhookRequest(event, { id: "w-1" });
    const post = async (request: RequestInit) => (await t.fetch("/sent/webhook", request)).status;
    expect(
      await post(await sentWebhookRequest(event, { id: "w-1", secret: "whsec_b3RoZXI=" }))
    ).toBe(401);
    expect(
      await post(await sentWebhookRequest(event, { at: Date.now() - 301_000, id: "w-1" }))
    ).toBe(401);
    expect(await post({ ...good, body: good.body.replace("DELIVERED", "FAILED") })).toBe(401);
    expect(await post({ body: good.body, method: "POST" })).toBe(400);
    expect(await post({ ...good, body: "x".repeat(70_000) })).toBe(413);
    expect(await stored()).toEqual(before);

    expect(await post(good)).toBe(204);
    const after = await stored();
    expect(after).toMatchObject([{ status: "delivered" }]);
    vi.setSystemTime(Date.now() + 5000);
    expect(await post(good)).toBe(204);
    expect(await stored()).toEqual(after);
  });

  test("a report that beats our own record waits for it", async () => {
    const { press, stored, t, webhook } = await trip();
    await press("s1");
    const [{ _id: messageId }] = await stored();
    const job = await t.mutation(internal.customerPhoneMessages.claim, { messageId });
    const early = sentMessageEvent("m-early", "DELIVERED", Date.now());
    await webhook(early, "w-1");
    await webhook(early, "w-1");
    await webhook(sentMessageEvent("m-early", "SENT", Date.now() - 1000), "w-2");
    const events = () => t.run((ctx) => ctx.db.query("customerPhoneMessageEvents").collect());
    expect(await events()).toHaveLength(2);
    await t.mutation(internal.customerPhoneMessages.complete, {
      attempt: job?.attempt ?? 0,
      messageId,
      outcome: { kind: "accepted", providerMessageId: "m-early" },
    });
    expect(await stored()).toMatchObject([{ status: "delivered" }]);
    expect(await events()).toHaveLength(0);
    await webhook(sentMessageEvent("not-ours", "SENT", Date.now()));
    expect(await events()).toHaveLength(1);
    vi.advanceTimersByTime(7 * DAY_MS);
    await pass(t);
    expect(await events()).toHaveLength(0);
  });
});

describe("agreeing and stopping", () => {
  const consents = (t: Harness) => t.run((ctx) => ctx.db.query("customerPhoneConsents").collect());

  test("an agreement keeps when, where and which wording", async () => {
    const { t } = await trip();
    expect(await consents(t)).toMatchObject([
      {
        action: "agreed",
        at: expect.any(Number),
        channel: "whatsapp",
        place: "traveller_form",
        wording: "2026-12-30",
      },
    ]);
    await expect(
      t.mutation(internal.customerPhoneContacts.recordAgreement, {
        channel: "whatsapp",
        phone: "99999 00001",
        place: "traveller_form",
        wording: "2026-12-30",
      })
    ).rejects.toThrow("PHONE_COUNTRY_CODE_MISSING");
  });

  test("a stop between queueing and sending: nothing is sent", async () => {
    const { press, stop, stored, t } = await trip();
    await press("s1");
    await stop();
    await pass(t, 180_000);
    expect(sent.requests).toHaveLength(0);
    expect(await stored()).toMatchObject([{ failureCode: "stopped", status: "skipped" }]);
  });

  test("STOP closes every channel until they agree again, and Sent is told both", async () => {
    const { agree, press, t, webhook } = await trip();
    await agree("rcs");
    vi.setSystemTime(Date.now() + 1000);
    await press("s1");
    await pass(t);
    const [contact] = sent.contacts.values();
    expect(contact).toMatchObject({ channel: "whatsapp", optOut: false, phone: PHONE });

    const stopAt = Date.now();
    await webhook(sentContactEvent("opt_out", PHONE, stopAt, "sms"));
    await pass(t);
    expect(contact.optOut).toBe(true);
    expect(await press("s2")).toMatchObject({ channel: "email" });

    // An older START that arrives late does not undo it.
    await webhook(sentContactEvent("opt_in", PHONE, stopAt - 500));
    expect(await press("s3")).toMatchObject({ channel: "email" });

    await agree();
    await pass(t);
    expect(contact.optOut).toBe(false);
    expect(await press("s4")).toMatchObject({ channel: "phone" });
    await pass(t);
    expect(sent.messages).toHaveLength(2);
  });

  test("START opens the channel it was sent on", async () => {
    const { press, stop, t, webhook } = await trip();
    await stop();
    vi.setSystemTime(Date.now() + 1000);
    await webhook(sentContactEvent("opt_in", PHONE, Date.now()));
    expect(await press("s1")).toMatchObject({ channel: "phone" });
    await pass(t);
    expect(sent.messages).toHaveLength(1);
  });

  test("a stop only Sent knew of is kept here too", async () => {
    const { press, t, webhook } = await trip();
    await press("s1");
    await pass(t);
    await webhook(sentMessageEvent(sent.messages[0].id, "FILTERED", Date.now(), "BUSINESS_004"));
    expect(await consents(t)).toMatchObject([
      { action: "agreed" },
      { action: "stopped", place: "sent_contact" },
    ]);
  });
});

describe("Sent's contacts", () => {
  test("hold the number, the channel and the stop, and nothing before the first message", async () => {
    const { press, t } = await trip();
    await pass(t);
    expect(sent.contacts.size).toBe(0);
    await press("s1");
    await pass(t);
    expect([...sent.contacts.values()]).toEqual([
      { channel: "whatsapp", id: expect.any(String), optOut: false, phone: PHONE },
    ]);
  });

  test("our records keep no number, name or link outside the contact row", async () => {
    const { press, t } = await trip();
    await press("s1");
    await pass(t);
    const [{ parameters }] = sent.messages;
    const everything = await t.run(async (ctx) => {
      // SAFETY: these are the schema's own table names.
      const names = Object.keys(schema.tables) as TableNames[];
      const rows = await Promise.all(names.map((name) => ctx.db.query(name).collect()));
      return {
        jobs: await ctx.db.system.query("_scheduled_functions").collect(),
        rows: Object.fromEntries(names.map((name, index) => [name, rows[index]])),
      };
    });
    expect(JSON.stringify(everything)).not.toContain(parameters.invite_code);
    expect(JSON.stringify(everything.jobs)).not.toContain(PHONE.slice(1));
    const messages = JSON.stringify([
      everything.rows.customerPhoneMessages,
      everything.rows.customerPhoneConsents,
    ]);
    expect(messages).not.toContain(PHONE.slice(1));
    expect(messages).not.toContain("Meera");
    expect(JSON.stringify(everything.rows.customerPhoneContacts)).not.toContain("Meera");
  });
});

test("whatever order things happen in: one send each, none after a stop, never backwards", async () => {
  const ORDER = ["accepted", "sent", "failed", "delivered", "read"];
  const seen = new Set<string>();
  await forRandomCases(30, async ({ chance, int, note, pick }) => {
    connect();
    vi.setSystemTime(NOW);
    const { agree, press, stop, stored, t, webhook } = await trip({ email: "" });
    let stopped = false;
    let deleted = false;
    let presses = 0;
    let allowed = 0;
    const furthest = new Map<string, number>();
    const look = async () => {
      for (const { _id, status } of await stored()) {
        const rank = ORDER.indexOf(status);
        expect(rank).toBeGreaterThanOrEqual(furthest.get(_id) ?? -1);
        furthest.set(_id, rank);
      }
      // Each message has its own key, and Sent took each key at most once.
      const keys = sent.messages.map(({ key }) => key);
      expect(new Set(keys).size).toBe(keys.length);
      if (stopped || deleted) {
        expect(sent.requests.length).toBe(allowed);
      }
    };
    for (let step = int(8, 20); step > 0; step -= 1) {
      const what = pick([
        "press",
        "press",
        "work",
        "wait",
        "report",
        "report",
        "stop",
        "agree",
        "agree",
        "forget",
      ] as const);
      note(what);
      vi.setSystemTime(Date.now() + 1000);
      switch (what) {
        case "press":
          presses += 1;
          sent.answers.push(
            pick<SentAnswer>([
              "ok",
              "ok",
              "ok",
              "ok",
              "lost",
              "unreadable",
              { code: "BUSINESS_002", retryAfter: 1, status: 429 },
              { code: "BUSINESS_012", status: 400 },
            ])
          );
          // Without an email address, nobody is left to invite once they stopped.
          await press(`s${presses}`).catch(() => note("refused"));
          break;
        case "work":
          await Promise.all(
            (await stored()).flatMap(({ _id: messageId }) => [
              t.action(dispatch, { messageId }),
              t.action(dispatch, { messageId }),
            ])
          );
          break;
        case "report": {
          const message = sent.messages[int(0, Math.max(0, sent.messages.length - 1))];
          if (message) {
            const status = pick([
              "QUEUED",
              "SENT",
              "DELIVERED",
              "READ",
              "FAILED",
              "FAILED",
            ] as const);
            const event = sentMessageEvent(message.id, status, Date.now() - int(0, 3) * 1000);
            expect(await webhook(event)).toBe(204);
            if (chance(2)) {
              await webhook(event);
            }
          }
          break;
        }
        case "stop":
          await stop();
          stopped = true;
          allowed = sent.requests.length;
          break;
        case "agree":
          await agree();
          stopped = false;
          deleted = false;
          break;
        case "forget":
          await t.run(async (ctx) => {
            const { forgetPhones } = await import("./lib/customerPhoneConsent");
            await forgetPhones(ctx, [PHONE]);
          });
          deleted = true;
          allowed = sent.requests.length;
          break;
        default:
          await pass(t, int(1, 90) * 1000);
      }
      await look();
    }
    await pass(t, 300_000);
    await look();
    for (const { failureCode, status } of await stored()) {
      seen.add(status === "skipped" ? (failureCode ?? "") : status);
    }
  });
  // The cases are worth something only while they reach these ends.
  for (const end of ["accepted", "failed", "read", "refused", "stopped", "unclear"]) {
    expect(seen).toContain(end);
  }
}, 60_000);
