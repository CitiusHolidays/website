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
import {
  commitRows,
  installImportEncryptionKey,
  sheetRow,
} from "../test-helpers/passengerImportHarness";
import { forRandomCases } from "../test-helpers/randomCases";
import { api, internal } from "./_generated/api";
import type { Doc, Id, TableNames } from "./_generated/dataModel";
import { actor, addTraveller, NOW, harness as plainHarness, seed } from "./crm/appTrip.fixture";
import { everyValueOf } from "./crm/importSavedValues";
import { forgetPhones } from "./lib/customerPhoneConsent";
import { reachablePhone } from "./lib/customerPhoneOutbox";
import { keepStop } from "./lib/customerPhoneStops";
import schema from "./schema";

/**
 * Invites to phones through the real command, outbox, sender and webhook route, against a fake Sent.
 * Synthetic people and numbers only; nothing leaves the test.
 */

const dispatch = makeFunctionReference<"action", { messageId: Id<"customerPhoneMessages"> }, null>(
  "customerPhoneMessageActions:dispatch"
);
installImportEncryptionKey();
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
/** Set by a test to have Sent's contact calls fail. */
let contactsDown = false;
/** Sees each message request before Sent answers it. */
let onRequest: (request: { first_name: string; to: string }) => void = () => undefined;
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
  contactsDown = false;
  onRequest = () => undefined;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "https://api.resend.com/emails") {
      emails.push(JSON.parse(String(init.body)));
      return Response.json({ id: `resend-${emails.length}` });
    }
    if (contactsDown && url.includes("/contacts")) {
      return Response.json({ success: false }, { status: 500 });
    }
    if (url.endsWith("/messages")) {
      const body = JSON.parse(String(init.body));
      onRequest({ first_name: body.template.parameters.first_name, to: body.to[0] });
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
    givenName: "Meera",
    surname: "Nair",
  });
  if (switchedOn) {
    await switchPhones(t, "enabled");
  }
  const agree = (on = channel, { at = Date.now(), who = meera } = {}) =>
    t.mutation(internal.customerPhoneContacts.recordAgreement, {
      agreedAt: at,
      channel: on,
      place: "traveller_form",
      travellerId: who,
      wording: "2026-12-30",
    });
  if (agreed) {
    await agree();
    // An agreement and a stop in the same instant count as a stop.
    vi.setSystemTime(Date.now() + 1000);
  }
  const ops = actor(t, "ops-head");
  const press = (clientSendId: string, who = meera) =>
    ops.mutation(api.customerTripInviteEmails.send, {
      clientSendId,
      expectedRecipientCount: 1,
      jobCardId,
      travellerIds: [who],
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
  let sheets = 0;
  /** A passenger sheet with this number for one traveller. An identical sheet would be a repeat. */
  const bringSheet = async (contactNo: string, givenName = "Meera") => {
    sheets += 1;
    // The saved number is the last upload's own, so the sheet may change it.
    await t.run(async (ctx) => {
      const guests = await ctx.db.query("travellers").collect();
      await Promise.all(
        guests.map(async (guest) =>
          ctx.db.patch("travellers", guest._id, { importedValues: await everyValueOf(guest) })
        )
      );
    });
    const { updated } = await commitRows({ ids: [], jobCardId, ops, t }, [
      { ...sheetRow("Nair", givenName), contactNo, sourceRowNumber: sheets + 1 },
    ]);
    expect(updated).toBe(1);
  };
  return { ...seeded, agree, bringSheet, meera, ops, press, row, stop, stored, t, webhook };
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
    expect(await t.run((ctx) => reachablePhone(ctx, phone, () => NOW))).toEqual({ failure });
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
        const travellerId = await ctx.db.insert("travellers", {
          ...details,
          contactNo,
          email: "",
        });
        rows.push(travellerId);
        const contactId = await ctx.db.insert("customerPhoneContacts", {
          agreedAt: NOW,
          channel: "whatsapp",
          createdAt: NOW,
          phone: contactNo,
          updatedAt: NOW,
        });
        await ctx.db.insert("customerPhoneConsents", {
          action: "agreed",
          at: NOW,
          channel: "whatsapp",
          contactId,
          jobCardId,
          place: "traveller_form",
          travellerId,
          wording: "synthetic",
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

  test("too busy: tried again when Sent said, with the same words, three times at most", async () => {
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
    sent.answers.push(busy, busy, busy, busy);
    await always.press("s1");
    await pass(always.t, 600_000);
    expect(sent.requests).toHaveLength(3);
    expect(await always.stored()).toMatchObject([{ status: "refused" }]);
  });

  test.each([
    ["no delay", undefined],
    ["a delay over five minutes", 900],
  ])(
    "too busy with %s: Sent's guide says not to retry, and staff see it",
    async (_why, retryAfter) => {
      const { press, row, t } = await trip();
      sent.answers.push({ code: "BUSINESS_002", retryAfter, status: 429 });
      await press("s1");
      await pass(t, 1_000_000);
      expect(sent.requests).toHaveLength(1);
      expect(await row()).toMatchObject({
        delivery: { failure: "not_accepted", status: "failed" },
      });
    }
  );

  test("a retry that would say something else is not sent under the same key", async () => {
    const { meera, press, stored, t } = await trip();
    sent.answers.push({ code: "BUSINESS_002", retryAfter: 30, status: 429 });
    await press("s1");
    await pass(t);
    await t.run((ctx) => ctx.db.patch("travellers", meera, { fullName: "Mira Nair" }));
    await pass(t, 60_000);
    expect(sent.requests).toHaveLength(1);
    expect(await stored()).toMatchObject([
      { failureCode: "changed_before_retry", status: "skipped" },
    ]);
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

  test("a sheet that changes the number ends the link too, and one that keeps it does not", async () => {
    const { bringSheet, press, row, t } = await trip();
    await press("s1");
    await pass(t);
    await bringSheet("+91 99999-00001");
    expect(await row()).toMatchObject({ invite: { status: "pending" } });
    await bringSheet("");
    expect(await row()).toMatchObject({ invite: { status: "pending" } });
    await bringSheet("+91 99999 00002");
    expect(await row()).toMatchObject({ invite: { status: "revoked" } });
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
    const bare = await trip({ agreed: false, phone: "99999 00001" });
    await expect(bare.agree()).rejects.toThrow("PHONE_COUNTRY_CODE_MISSING");
  });

  test("a yes counts from when it was given, and never from the future", async () => {
    const { agree, press, stop } = await trip({ agreed: false });
    await expect(agree("whatsapp", { at: Date.now() + 60_000 })).rejects.toThrow(
      "PHONE_AGREEMENT_IN_FUTURE"
    );
    vi.setSystemTime(Date.now() + 60_000);
    await stop();
    vi.setSystemTime(Date.now() + 60_000);
    // Written down only now, but given before the stop.
    await agree("whatsapp", { at: Date.now() - 90_000 });
    expect(await press("s1")).toMatchObject({ channel: "email" });
    await agree();
    expect(await press("s2")).toMatchObject({ channel: "phone" });
  });

  test("a stop in the same second as a yes wins, as Sent stamps whole seconds", async () => {
    const { agree, press, webhook } = await trip({ agreed: false });
    vi.setSystemTime(NOW + 60_700);
    await agree();
    vi.setSystemTime(NOW + 60_900);
    await webhook(sentContactEvent("opt_out", PHONE, Date.now()));
    expect(await press("s1")).toMatchObject({ channel: "email" });
  });

  test("on a shared number each person says yes for themselves, and a stop is for all", async () => {
    const { agree, jobCardId, press, t, webhook } = await trip();
    const ravi = await addTraveller(t, jobCardId, {
      contactNo: PHONE,
      email: "ravi@day-plans.test",
      fullName: "Ravi Nair",
    });
    expect(await press("s1", ravi)).toMatchObject({ channel: "email" });
    await agree("whatsapp", { who: ravi });
    vi.setSystemTime(Date.now() + 1000);
    expect(await press("s2", ravi)).toMatchObject({ channel: "phone" });
    await webhook(sentContactEvent("opt_out", PHONE, Date.now()));
    await pass(t);
    expect(sent.requests).toHaveLength(0);
    expect(await press("s3")).toMatchObject({ channel: "email" });

    // START does not say which of the two it is.
    await webhook(sentContactEvent("opt_in", PHONE, Date.now()));
    expect(await press("s4")).toMatchObject({ channel: "email" });
    await agree("whatsapp", { who: ravi });
    // With no address, the invite that was stopped is not followed by an email.
    await t.run((ctx) => ctx.db.patch("travellers", ravi, { email: "" }));
    expect(await press("s5")).toMatchObject({ channel: "email" });
    expect(await press("s6", ravi)).toMatchObject({ channel: "phone" });
  });

  test("a stop between queueing and sending: nothing is sent", async () => {
    const { press, stop, stored, t } = await trip();
    await press("s1");
    await stop();
    await pass(t, 180_000);
    expect(sent.requests).toHaveLength(0);
    expect(await stored()).toMatchObject([{ failureCode: "stopped", status: "skipped" }]);
  });

  test("a STOP kept beside the number, as an older version leaves it: nothing is sent", async () => {
    const { press, stored, t } = await trip();
    await press("s1");
    await t.run((ctx) => keepStop(ctx, PHONE, Date.now() + 1000));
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

  test("a refusal for the stop they already ended is not a new stop", async () => {
    const { agree, press, stop, t, webhook } = await trip({ email: "" });
    await press("s1");
    await pass(t);
    await stop();
    await pass(t);
    contactsDown = true;
    await agree();
    vi.setSystemTime(Date.now() + 1000);
    await press("s2");
    await pass(t);
    const [, refused] = sent.messages;
    expect(refused.optedOut).toBe(true);
    const report = (at: number) =>
      webhook(sentMessageEvent(refused.id, "FILTERED", at, "BUSINESS_004"));
    const stops = async () => (await consents(t)).filter(({ action }) => action === "stopped");
    // Before Sent hears of the new yes, and once more after.
    await report(Date.now());
    contactsDown = false;
    await pass(t, 90_000);
    await report(Date.now());
    expect(await stops()).toHaveLength(1);
    await press("s3");
    await pass(t);
    expect(sent.messages[2]).toMatchObject({ optedOut: false });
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

  test("Sent lost the contact: it is found by number, and a later stop reaches it", async () => {
    const { press, stop, t } = await trip({ email: "" });
    await press("s1");
    await pass(t);
    sent.contacts.clear();
    await press("s2");
    await pass(t);
    await stop();
    await pass(t);
    expect([...sent.contacts.values()]).toMatchObject([{ optOut: true, phone: PHONE }]);
  });

  test("a change Sent never takes leaves a trace, without the number", async () => {
    const lines = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { press, stop, t } = await trip();
    await press("s1");
    await pass(t);
    contactsDown = true;
    await stop();
    const contact = () => t.run((ctx) => ctx.db.query("customerPhoneContacts").first());
    for (const minutes of [0, 1, 10, 60, 720]) {
      expect(await contact()).not.toHaveProperty("syncGaveUpAt");
      vi.advanceTimersByTime(minutes * 60_000 + 1000);
      await t.finishInProgressScheduledFunctions();
    }
    expect(await contact()).toMatchObject({ syncGaveUpAt: expect.any(Number) });
    expect(lines.mock.calls).toEqual([
      ["customer_phone_contact_sync_gave_up", { contactId: (await contact())?._id }],
    ]);
    contactsDown = false;
    vi.setSystemTime(Date.now() + 1000);
    await stop();
    await pass(t);
    expect(await contact()).not.toHaveProperty("syncGaveUpAt");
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

const OTHER_PHONE = "+919999900002";
const ORDER = ["accepted", "sent", "failed", "delivered", "read"];
const second = (at: number) => Math.floor(at / 1000);

/**
 * What the rules say, kept apart from the code: who said yes on which number, and when each number
 * stopped. Whole seconds, and in the same one the stop wins.
 */
function rules() {
  const yes = new Map<string, number>();
  const stops = new Map<string, number>();
  const phoneOf = new Map([
    ["Meera", PHONE],
    ["Ravi", PHONE],
  ]);
  const saidOn = (phone: string) => [...yes.keys()].filter((key) => key.endsWith(phone));
  const agree = (name: string, at: number) => {
    const key = `${name} ${phoneOf.get(name)}`;
    yes.set(key, Math.max(yes.get(key) ?? 0, second(at)));
  };
  return {
    agree,
    forget: (phone: string) => {
      stops.delete(phone);
      for (const key of saidOn(phone)) {
        yes.delete(key);
      }
    },
    mayGet: (name: string, phone: string) =>
      phoneOf.get(name) === phone && (yes.get(`${name} ${phone}`) ?? 0) > (stops.get(phone) ?? 0),
    phoneOf,
    start: (phone: string, at: number) => {
      const [key, another] = saidOn(phone);
      const name = key?.split(" ")[0] ?? "";
      if (key && !another && phoneOf.get(name) === phone) {
        agree(name, at);
      }
    },
    stop: (phone: string, at: number) => {
      stops.set(phone, Math.max(stops.get(phone) ?? 0, second(at)));
    },
    stops,
  };
}

/** Whoever was messaged on this number is stopped at Sent as well. */
async function expectStoppedAtSent(t: Harness) {
  const known = await t.run((ctx) =>
    ctx.db
      .query("customerPhoneContacts")
      .withIndex("by_phone", (q) => q.eq("phone", PHONE))
      .unique()
  );
  if (known?.firstMessagedAt !== undefined) {
    const atSent = [...sent.contacts.values()].filter(({ phone }) => phone === PHONE);
    expect(atSent).toMatchObject([{ optOut: true }]);
  }
}

/** How a message ended, in the words the test asks for below. */
function endsOf({ failureCode, status }: Doc<"customerPhoneMessages">) {
  if (failureCode === "BUSINESS_004") {
    return [status, "refused for an old stop"];
  }
  if (status === "delivered" || status === "read") {
    return ["arrived"];
  }
  return [status === "skipped" ? (failureCode ?? "") : status];
}

test("whatever order things happen in: one send each, none after a stop, never backwards", async () => {
  const seen = new Set<string>();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await forRandomCases(40, async ({ chance, int, note, pick }) => {
    // The work a case left waiting must not reach the next one's Sent.
    vi.clearAllTimers();
    connect();
    vi.setSystemTime(NOW);
    const { agree, bringSheet, jobCardId, meera, press, stored, t, webhook } = await trip({
      agreed: false,
      email: "",
    });
    const ravi = await addTraveller(t, jobCardId, {
      contactNo: PHONE,
      email: "",
      fullName: "Ravi Nair",
      givenName: "Ravi",
      surname: "Nair",
    });
    const idOf = { Meera: meera, Ravi: ravi };
    const say = rules();
    let presses = 0;
    const forgottenStops = new Set<string>();
    const wrong: string[] = [];
    onRequest = ({ first_name: name, to }) => {
      if (!say.mayGet(name, to)) {
        wrong.push(`${name} was messaged against the rules`);
      }
    };
    const furthest = new Map<string, number>();
    const look = async () => {
      expect(wrong).toEqual([]);
      for (const { _id, status } of await stored()) {
        const rank = ORDER.indexOf(status);
        expect(rank).toBeGreaterThanOrEqual(furthest.get(_id) ?? -1);
        furthest.set(_id, rank);
      }
      // Each message has its own key, and Sent took each key at most once.
      const keys = sent.messages.map(({ key }) => key);
      expect(new Set(keys).size).toBe(keys.length);
      // Every stop here was really said: a refusal for an old one never became a new one.
      const contacts = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
      for (const { phone, stoppedAt } of contacts) {
        if (forgottenStops.has(phone) && second(stoppedAt ?? 0) > (say.stops.get(phone) ?? 0)) {
          // We forgot the stop with the number, but Sent had not: to us its refusal is news.
          say.stop(phone, stoppedAt ?? 0);
        }
        expect([phone, second(stoppedAt ?? 0)]).toEqual([phone, say.stops.get(phone) ?? 0]);
      }
    };
    const work = async () => {
      await Promise.all(
        (await stored()).flatMap(({ _id: messageId }) => [
          t.action(dispatch, { messageId }),
          t.action(dispatch, { messageId }),
        ])
      );
    };
    const answer = () =>
      pick<SentAnswer>([
        "ok",
        "ok",
        "ok",
        "ok",
        "lost",
        "unreadable",
        { code: "BUSINESS_002", retryAfter: 1, status: 429 },
        { code: "BUSINESS_012", status: 400 },
      ]);
    const report = async () => {
      if (sent.messages.length === 0) {
        return;
      }
      const { id, optedOut } = pick(sent.messages);
      const at = Date.now() - int(0, 3) * 1000;
      const event = optedOut
        ? sentMessageEvent(id, "FILTERED", at, "BUSINESS_004")
        : sentMessageEvent(
            id,
            pick(["QUEUED", "SENT", "DELIVERED", "READ", "FAILED", "FAILED"] as const),
            at
          );
      expect(await webhook(event)).toBe(204);
      if (chance(2)) {
        await webhook(event);
      }
    };
    type Name = keyof typeof idOf;
    const steps = {
      agree: async (name: Name) => {
        const at = Date.now() - (chance(4) ? int(1, 5) * 1000 : 0);
        await agree("whatsapp", { at, who: idOf[name] });
        say.agree(name, at);
      },
      contactsFail: () => {
        contactsDown = !contactsDown;
        return Promise.resolve();
      },
      forget: async (_name: Name, phone: string) => {
        if ([...sent.contacts.values()].some((one) => one.phone === phone && one.optOut)) {
          forgottenStops.add(phone);
        }
        say.forget(phone);
        await t.run((ctx) => forgetPhones(ctx, [phone]));
      },
      press: async (name: Name) => {
        sent.answers.push(answer());
        presses += 1;
        // Without an email address, nobody is left to invite while they may not be messaged.
        await press(`s${presses}`, idOf[name]).catch(() => note("refused"));
      },
      report,
      sentForgets: () => {
        sent.contacts.clear();
        return Promise.resolve();
      },
      sheet: async (name: Name) => {
        const next = pick([PHONE, OTHER_PHONE]);
        say.phoneOf.set(name, next);
        await bringSheet(next, name);
      },
      start: async (_name: Name, phone: string) => {
        say.start(phone, Date.now());
        await webhook(sentContactEvent("opt_in", phone, Date.now()));
      },
      stop: async (_name: Name, phone: string) => {
        say.stop(phone, Date.now());
        await webhook(sentContactEvent("opt_out", phone, Date.now()));
      },
      wait: () => pass(t, int(1, 90) * 1000),
      work,
    };
    // The usual ones come up more often.
    const usual = ["agree", "agree", "press", "press", "press", "report", "report"] as const;
    const step = async (what: keyof typeof steps, name: Name) => {
      note(`${what} ${name}`);
      // On quarter seconds, so that a yes and a stop often share a whole one.
      vi.setSystemTime((Math.floor(Date.now() / 250) + pick([1, 1, 4, 9])) * 250);
      await steps[what](name, say.phoneOf.get(name) ?? PHONE);
      await look();
    };
    if (chance(3)) {
      // Chance alone hardly ever gets here: they came back, and Sent has not heard of it.
      for (const what of [
        "agree",
        "press",
        "wait",
        "stop",
        "wait",
        "contactsFail",
        "agree",
        "press",
        "wait",
        "report",
        "report",
      ] as const) {
        await step(what, "Meera");
      }
    }
    for (let left = int(10, 24); left > 0; left -= 1) {
      const name = pick(["Meera", "Meera", "Ravi"] as const);
      const what = pick([
        ...usual,
        "agree",
        "contactsFail",
        "forget",
        "sentForgets",
        "sheet",
        "start",
        "stop",
        "wait",
        "wait",
        "work",
      ] as const);
      await step(what, name);
    }
    // Whatever failed before, the next stop reaches Sent and nothing follows it.
    contactsDown = false;
    await pass(t, 3000);
    vi.setSystemTime(Date.now() + 2000);
    say.stop(PHONE, Date.now());
    await webhook(sentContactEvent("opt_out", PHONE, Date.now()));
    await pass(t, 5000);
    await look();
    await expectStoppedAtSent(t);
    for (const end of (await stored()).flatMap(endsOf)) {
      seen.add(end);
    }
  });
  // The cases are worth something only while they reach these ends.
  for (const end of [
    "accepted",
    "failed",
    "invite_no_longer_valid",
    "arrived",
    "refused",
    "refused for an old stop",
    "stopped",
    "unclear",
  ]) {
    expect(seen).toContain(end);
  }
}, 60_000);

describe("a trip staff took away", () => {
  const takeFrom = (t: Harness, jobCardId: Id<"jobCards">, travellerId: Id<"travellers">) =>
    t.run(async (ctx) => {
      const staff = await ctx.db.query("staffUsers").first();
      if (!staff) {
        throw new Error("The fixture has no staff");
      }
      await ctx.db.insert("customerTripAccessHolds", {
        authUserIds: [],
        emails: [],
        endedTripIds: [],
        jobCardId,
        takenAt: Date.now(),
        takenByName: "Synthetic",
        takenByStaffId: staff._id,
        takenReason: "Left the company",
        travellerId,
      });
    });

  test.each([
    ["phone", true],
    ["email", false],
  ])("an invite that already waits by %s is not sent", async (_channel, agreed) => {
    const { jobCardId, meera, press, t } = await trip({ agreed });
    await press("s1");
    await takeFrom(t, jobCardId, meera);
    await pass(t, 5000);
    expect(sent.requests).toHaveLength(0);
    expect(emails).toHaveLength(0);
  });

  test("the preview names the reason while phone messages are on", async () => {
    const { jobCardId, meera, ops, press, t } = await trip();
    await takeFrom(t, jobCardId, meera);
    expect(
      await ops.query(api.customerTripInviteEmails.preview, { jobCardId, travellerIds: [meera] })
    ).toMatchObject({ recipientCount: 0, skipped: [{ reason: "access_taken_away" }] });
    await expect(press("s1")).rejects.toThrow("changed");
  });
});
