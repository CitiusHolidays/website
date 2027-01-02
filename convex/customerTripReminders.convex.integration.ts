import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  type FakeSent,
  fakeSent,
  SENT_TEST_SECRET,
  sentContactEvent,
  sentWebhookRequest,
} from "../test-helpers/fakeSent";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import betterAuthSchema from "./betterAuth/schema";
import {
  type Actor,
  actor,
  addTraveller,
  NOW,
  harness as plainHarness,
  seed,
} from "./crm/appTrip.fixture";
import { eraseCustomerAccount } from "./lib/accountErasure";
import { phoneCodeFor, phoneCodeHash } from "./lib/customerPhoneCode";

/**
 * Trip reminders through the real commands, outbox, sender and webhook, against a fake Sent.
 * Synthetic people and numbers only; nothing leaves the test.
 */

const PHONE = "+919999900001";
const OTHER_PHONE = "+919999900002";
const CODE = /^\d{6}$/;
const SETTINGS = {
  BETTER_AUTH_SECRET: "auth-secret-for-tests",
  SENT_DAY_PLAN_TEMPLATE: "day_plan",
  SENT_DM_API_KEY: "sent-key-for-tests",
  SENT_PHONE_CODE_TEMPLATE: "phone_code",
  SENT_WEBHOOK_SECRET: SENT_TEST_SECRET,
};
const betterAuthModules = import.meta.glob(["./betterAuth/**/*.ts", "!./betterAuth/**/*.test.ts"]);
const DAY_MS = 24 * 60 * 60 * 1000;
const HOURS_6 = 6 * 60 * 60 * 1000;
type Harness = ReturnType<typeof plainHarness>;

let sent: FakeSent;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  for (const [name, value] of Object.entries(SETTINGS)) {
    vi.stubEnv(name, value);
  }
  sent = fakeSent();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const reply = await sent.answer(url, init);
    if (!reply) {
      throw new Error("Unexpected request");
    }
    return reply;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function pass(t: Harness, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    vi.advanceTimersByTime(Math.min(1000, end - Date.now()));
    await t.finishInProgressScheduledFunctions();
  }
}

async function setSwitch(t: Harness, state: "disabled" | "enabled", keys: readonly string[]) {
  await t.run(async (ctx) => {
    if (!(await ctx.db.query("operationalControlPlaneState").first())) {
      await ctx.db.insert("operationalControlPlaneState", {
        activatedAt: NOW,
        activatedBy: "synthetic",
        activatedByName: "Synthetic",
        key: "global",
        reason: "Synthetic activation",
        revision: 1,
      });
    }
    for (const key of keys) {
      if (
        key !== "crm.customer_trip_access" &&
        key !== "messages.customer_phone" &&
        key !== "messages.trip_reminders"
      ) {
        throw new Error("Not a switch of this test");
      }
      const row = await ctx.db
        .query("operationalControlStates")
        .withIndex("by_key", (q) => q.eq("key", key))
        .first();
      if (row) {
        await ctx.db.patch("operationalControlStates", row._id, { state });
      } else {
        await ctx.db.insert("operationalControlStates", {
          key,
          reason: "Synthetic",
          revision: 1,
          state,
          updatedAt: NOW,
          updatedBy: "synthetic",
          updatedByName: "Synthetic",
        });
      }
    }
  });
}

/** Asha and Ravi each have the confirmed trip in their Travel Account. */
async function trip({ switchedOn = true } = {}) {
  const t = plainHarness();
  rateLimiterTest.register(t, "rateLimiter");
  const { jobCardId } = await seed(t);
  const offerId = await t.run(async (ctx) => {
    const job = await ctx.db.get("jobCards", jobCardId);
    if (!job?.proposalId) {
      throw new Error("The fixture's Job Card has no Proposal");
    }
    const queryId = await ctx.db.insert("queries", {
      clientName: "Synthetic Dealers Meet",
      contractingStatus: "Order Confirmed",
      createdAt: NOW,
      createdBy: "synthetic",
      destination: "Srinagar",
      paxCount: 2,
      queryCode: "Q-REMIND-01",
      queryType: "MICE",
      salesStatus: "Order Confirmed",
      ticketingScope: "Domestic",
      travelStartDate: "2026-12-09",
      travelType: "Domestic Travel",
      updatedAt: NOW,
    });
    const confirmedOfferId = await ctx.db.insert("confirmedOffers", {
      airfarePerPax: 0,
      confirmedPax: 2,
      createdAt: NOW,
      createdBy: "synthetic",
      destination: "Srinagar",
      landCostPerPax: 0,
      profitPerPax: 0,
      proposalId: job.proposalId,
      queryId,
      sellingPricePerPax: 0,
      travelEndDate: "2026-12-12",
      travelStartDate: "2026-12-09",
      updatedAt: NOW,
      visaCostPerPax: 0,
    });
    await ctx.db.patch("queries", queryId, { confirmedOfferId });
    await ctx.db.patch("jobCards", jobCardId, { queryId });
    for (const key of ["asha", "ravi"]) {
      const authUserId = `https://day-plans.test|${key}`;
      await ctx.db.insert("userProfiles", {
        authUserId,
        createdAt: NOW,
        email: `${key}@day-plans.test`,
        name: `${key === "asha" ? "Asha" : "Ravi"} Surname`,
        updatedAt: NOW,
      });
      await ctx.db.insert("customerJourneyEntitlements", {
        authUserId,
        capabilities: ["view_confirmed_trip"],
        confirmedOfferId,
        createdAt: NOW,
        queryId,
        role: "traveller",
        source: "crm_operator_grant",
        updatedAt: NOW,
      });
    }
    return confirmedOfferId;
  });
  if (switchedOn) {
    await setSwitch(t, "enabled", ["messages.customer_phone", "messages.trip_reminders"]);
  }
  const as = (key: Actor) => actor(t, key);
  const askCode = (phone = PHONE, key: Actor = "asha") =>
    as(key).mutation(api.customerTripReminders.requestCode, { phone });
  const enter = (code: string, key: Actor = "asha") =>
    as(key).mutation(api.customerTripReminders.confirmCode, { code });
  const lastCode = () => [...sent.messages].pop()?.parameters.code ?? "";
  const prove = async (phone = PHONE, key: Actor = "asha") => {
    await askCode(phone, key);
    await pass(t);
    expect(await enter(lastCode(), key)).toMatchObject({ status: "verified" });
  };
  const choose = (wanted: boolean, key: Actor = "asha") =>
    as(key).mutation(api.customerTripReminders.choose, { confirmedOfferId: offerId, wanted });
  const mine = (key: Actor = "asha") =>
    as(key).query(api.customerTripReminders.getMine, { referenceNow: Date.now() });
  let revisions = 0;
  const publish = async (travelBatchId?: Id<"travelBatches">) => {
    const ops = as("ops-head");
    revisions += 1;
    const draft = await ops.mutation(api.crm.dayPlans.saveDraft, {
      days: [
        {
          date: "2026-12-09",
          stops: [
            {
              endTime: null,
              id: "stop-1",
              mapPlace: null,
              meetingPoint: null,
              note: null,
              place: `Dal Lake, take ${revisions}`,
              time: "09:00",
            },
          ],
          title: "Lake",
        },
      ],
      expectedRevision: 0,
      jobCardId,
      title: "Plan",
      travelBatchId,
    });
    const { id } = await ops.mutation(api.crm.dayPlans.publish, {
      changeNote: "The lake moved to the morning",
      draftId: draft.id,
      expectedRevision: draft.revision,
    });
    return id;
  };
  const planMessages = () => sent.messages.filter((message) => !message.parameters.code);
  const outcomes = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("customerPhoneMessages").collect())
        .filter((row) => row.template === "day_plan")
        .map((row) => row.failureCode ?? row.status)
    );
  return {
    as,
    askCode,
    choose,
    enter,
    jobCardId,
    lastCode,
    mine,
    offerId,
    outcomes,
    planMessages,
    prove,
    publish,
    t,
  };
}

describe("proving a number", () => {
  test("a six digit code goes to the number, is stored nowhere, and works once", async () => {
    const { askCode, enter, lastCode, mine, t } = await trip();
    expect(await askCode("+91 99999 00001")).toEqual({ phone: "•••• 0001", status: "sent" });
    await pass(t);
    expect(sent.requests).toHaveLength(1);
    expect(sent.requests[0]).toMatchObject({ channel: ["whatsapp"], to: [PHONE] });
    const code = lastCode();
    expect(code).toMatch(CODE);
    const stored = await t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("customerPhoneCodes").collect(),
        await ctx.db.query("customerPhoneMessages").collect(),
      ])
    );
    expect(stored).not.toContain(`"${code}"`);
    expect(stored).not.toContain(PHONE);
    expect(await enter(` ${code.slice(0, 3)} ${code.slice(3)}`)).toEqual({
      phone: "•••• 0001",
      status: "verified",
      tripsOn: [],
    });
    expect(await enter(code)).toEqual({ status: "ended" });
    expect(await mine()).toEqual({ available: true, phone: "•••• 0001", tripsOn: [] });
  });

  test("five wrong tries end a code, also for the right digits", async () => {
    const { askCode, enter, lastCode, mine, t } = await trip();
    await askCode();
    await pass(t);
    const right = lastCode();
    const wrong = right === "000000" ? "000001" : "000000";
    for (const triesLeft of [4, 3, 2, 1]) {
      expect(await enter(wrong)).toEqual({ status: "wrong", triesLeft });
    }
    expect(await enter(wrong)).toEqual({ status: "ended" });
    expect(await enter(right)).toEqual({ status: "ended" });
    expect((await mine()).phone).toBeNull();
  });

  test("a code lasts ten minutes, a newer one ends the older, and nobody else can use it", async () => {
    const { askCode, enter, lastCode, t } = await trip();
    await askCode();
    await pass(t);
    const first = lastCode();
    expect(await enter(first, "ravi")).toEqual({ status: "ended" });
    await askCode();
    await pass(t);
    expect(lastCode()).not.toBe(first);
    expect(await enter(first)).toMatchObject({ status: "wrong" });
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    expect(await enter(lastCode())).toEqual({ status: "ended" });
  });

  test("three codes a day for a number and five for an account, whoever asks", async () => {
    const { askCode, t } = await trip();
    const tooMany = { reason: "too_many", status: "refused" };
    for (const key of ["asha", "ravi", "asha"] as const) {
      expect(await askCode(PHONE, key)).toMatchObject({ status: "sent" });
    }
    expect(await askCode(PHONE, "ravi")).toEqual(tooMany);
    for (const phone of [OTHER_PHONE, "+919999900003", "+919999900004"]) {
      expect(await askCode(phone)).toMatchObject({ status: "sent" });
    }
    expect(await askCode("+919999900005")).toEqual(tooMany);
    await pass(t);
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000);
    expect(await askCode()).toMatchObject({ status: "sent" });
  });

  test.each([
    ["99999 00001", "number_unreadable"],
    ["+53 5 123 4567", "number_not_reachable"],
  ])("%s is refused as %s", async (phone, reason) => {
    const { askCode, t } = await trip();
    expect(await askCode(phone)).toEqual({ reason, status: "refused" });
    await pass(t);
    expect(sent.requests).toHaveLength(0);
  });

  test("a stranger cannot send a code to a number that asked for silence", async () => {
    const { askCode, t } = await trip();
    await t.mutation(internal.customerPhoneContacts.recordStop, {
      phone: PHONE,
      place: "staff",
      wording: "2026-12-30",
    });
    expect(await askCode()).toEqual({ reason: "number_stopped", status: "refused" });
    await pass(t);
    expect(sent.messages).toHaveLength(0);
  });

  test("nor to one whose STOP is all that is kept, which is not written down for it", async () => {
    const { askCode, t } = await trip();
    await stopFromPhone(t);
    expect(await askCode()).toEqual({ reason: "number_stopped", status: "refused" });
    await pass(t);
    expect(sent.messages).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect())).toEqual([]);
  });

  test("a number nobody proved is forgotten a day after its code", async () => {
    const { askCode, t } = await trip();
    await askCode();
    await pass(t);
    vi.advanceTimersByTime(25 * 60 * 60 * 1000);
    await pass(t, 5000);
    const kept = await t.run(async (ctx) => [
      ...(await ctx.db.query("customerPhoneContacts").collect()),
      ...(await ctx.db.query("customerPhoneCodes").collect()),
    ]);
    expect(kept).toEqual([]);
  });
});

describe("the choice for one trip", () => {
  test("proving a number answers which reminders are still on", async () => {
    const { askCode, choose, enter, lastCode, offerId, prove, t } = await trip();
    await prove(PHONE);
    await choose(true);
    const again = async (phone: string) => {
      await askCode(phone);
      await pass(t);
      return await enter(lastCode());
    };
    expect(await again(PHONE)).toMatchObject({ tripsOn: [offerId] });
    // The same last four digits, but another number.
    expect(await again("+919999800001")).toEqual({
      phone: "•••• 0001",
      status: "verified",
      tripsOn: [],
    });
  });

  test("a new day plan is told once to whoever asked, in words without a price or surname", async () => {
    const { choose, mine, offerId, outcomes, planMessages, prove, publish, t } = await trip();
    await prove();
    expect(await choose(true)).toEqual({ isOn: true });
    expect((await mine()).tripsOn).toEqual([offerId]);
    expect((await mine("ravi")).tripsOn).toEqual([]);
    const planId = await publish();
    await pass(t);
    expect(planMessages()).toHaveLength(1);
    expect(planMessages()[0]).toMatchObject({
      channel: "whatsapp",
      parameters: { first_name: "Asha", trip: "Srinagar trip" },
      to: PHONE,
    });
    // The job runs again, and again.
    await t.mutation(internal.customerTripReminders.announcePlan, { planId });
    await t.mutation(internal.customerTripReminders.announcePlan, { planId });
    await pass(t);
    expect(planMessages()).toHaveLength(1);
    await publish();
    await pass(t, HOURS_6 + 5000);
    expect(planMessages()).toHaveLength(2);
    expect(await outcomes()).toEqual(["accepted", "accepted"]);
  });

  test("a Travel Batch's own plan is not in the Account, so nobody is told", async () => {
    const { choose, jobCardId, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    const batch = await t.run((ctx) =>
      ctx.db
        .query("travelBatches")
        .withIndex("by_jobCardId", (q) => q.eq("jobCardId", jobCardId))
        .first()
    );
    await publish(batch?._id);
    await pass(t);
    expect(planMessages()).toHaveLength(0);
  });

  test("needs a proved number and one's own trip", async () => {
    const { as, choose, offerId, prove, t } = await trip();
    expect(await choose(true)).toEqual({ isOn: false });
    await prove();
    await t.run(async (ctx) => {
      const grants = await ctx.db.query("customerJourneyEntitlements").collect();
      for (const grant of grants.filter((row) => row.confirmedOfferId === offerId)) {
        await ctx.db.patch("customerJourneyEntitlements", grant._id, { revokedAt: NOW });
      }
    });
    expect(await choose(true)).toEqual({ isOn: false });
    expect(
      await as("asha").mutation(api.customerTripReminders.choose, {
        confirmedOfferId: "not-an-id",
        wanted: true,
      })
    ).toEqual({ isOn: false });
  });

  test.each([
    ["the customer switches it off", "reminder_off", (s: Setup) => s.choose(false)],
    ["access is taken away", "no_access", (s: Setup) => s.revoke()],
    ["STOP comes in from the phone", "stopped", (s: Setup) => s.stop()],
    ["the customer proves another number", "reminder_off", (s: Setup) => s.move()],
    [
      "an Admin switches reminders off",
      "delivery_control_disabled",
      (s: Setup) => setSwitch(s.t, "disabled", ["messages.trip_reminders"]),
    ],
    [
      "an Admin switches all phone messages off",
      "delivery_control_disabled",
      (s: Setup) => setSwitch(s.t, "disabled", ["messages.customer_phone"]),
    ],
  ])("a waiting message is dropped when %s", async (_what, reason, change) => {
    const set = await waiting();
    await change(set);
    await pass(set.t, 5000);
    expect(set.planMessages()).toHaveLength(0);
    expect(await set.outcomes()).toEqual([reason]);
  });

  test("off always works: switched off by an Admin, without access, after the trip is gone", async () => {
    const { as, choose, mine, offerId, prove, t } = await trip();
    await prove();
    await choose(true);
    await setSwitch(t, "disabled", ["messages.customer_phone", "messages.trip_reminders"]);
    vi.stubEnv("SENT_DM_API_KEY", "");
    await t.run(async (ctx) => {
      for (const grant of await ctx.db.query("customerJourneyEntitlements").collect()) {
        await ctx.db.patch("customerJourneyEntitlements", grant._id, { revokedAt: NOW });
      }
    });
    expect(await mine()).toEqual({ available: false, phone: "•••• 0001", tripsOn: [offerId] });
    expect(await choose(false)).toEqual({ isOn: false });
    expect((await mine()).tripsOn).toEqual([]);
    expect(
      await as("asha").mutation(api.customerTripReminders.choose, {
        confirmedOfferId: offerId,
        wanted: true,
      })
    ).toEqual({ isOn: false });
  });

  test("STOP shows as off, and the customer's own later yes counts again", async () => {
    const { choose, mine, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    await pass(t);
    await stopFromPhone(t);
    expect((await mine()).tripsOn).toEqual([]);
    vi.setSystemTime(Date.now() + 2000);
    expect(await choose(true)).toEqual({ isOn: true });
    await pass(t);
    await publish();
    await pass(t);
    expect(planMessages()).toHaveLength(1);
  });

  test("an unclear answer is never tried again, on this channel or another", async () => {
    const { choose, outcomes, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    const before = sent.requests.length;
    sent.answers.push("lost");
    await publish();
    await pass(t, 10 * 60 * 1000);
    expect(sent.requests).toHaveLength(before + 1);
    expect(await outcomes()).toEqual(["no_answer"]);
  });

  test("a trip that is over sends nothing, and its reminder cannot be switched on", async () => {
    const { choose, outcomes, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    // The last day in India counts as the trip; the day after does not.
    vi.setSystemTime(new Date("2026-12-12T18:00:00Z"));
    await publish();
    await pass(t);
    expect(planMessages()).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-12T19:00:00Z"));
    await publish();
    await pass(t, HOURS_6 + 5000);
    expect(planMessages()).toHaveLength(1);
    expect(await outcomes()).toEqual(["accepted", "trip_over"]);
    await choose(false);
    expect(await choose(true)).toEqual({ isOn: false });
  });

  test("ten plans in a few minutes make two messages: the first, and six hours on the newest", async () => {
    const { choose, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    for (let n = 0; n < 10; n += 1) {
      await publish();
      await pass(t, 20_000);
    }
    expect(planMessages()).toHaveLength(1);
    await pass(t, HOURS_6 - 210_000);
    expect(planMessages()).toHaveLength(1);
    await pass(t, 210_000);
    expect(planMessages()).toHaveLength(2);
    const newest = await t.run(async (ctx) => {
      const rows = await ctx.db.query("customerPhoneMessages").collect();
      const last = rows.filter((row) => row.status === "accepted").pop();
      return last?.planId && (await ctx.db.get("itineraries", last.planId));
    });
    expect(newest?.version).toBe(10);
    await publish();
    await pass(t, 20_000);
    expect(planMessages()).toHaveLength(2);
  });

  test("a new number while a plan waits: the old one hears no more, the new one hears of it", async () => {
    const { choose, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    await publish();
    await pass(t);
    await publish();
    await pass(t, 60_000);
    await prove(OTHER_PHONE);
    await choose(true);
    // Switching it off and on again must not queue the plan twice.
    await choose(false);
    await choose(true);
    await pass(t, 60_000);
    expect(planMessages().map(({ to }) => to)).toEqual([PHONE]);
    await pass(t, HOURS_6);
    expect(planMessages().map(({ to }) => to)).toEqual([PHONE, OTHER_PHONE]);
  });

  test("a message Sent refused does not hold back the next plan", async () => {
    const { choose, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    sent.answers.push({ code: "VALIDATION_001", status: 400 });
    await publish();
    await pass(t);
    expect(planMessages()).toHaveLength(0);
    await publish();
    await pass(t);
    expect(planMessages()).toHaveLength(1);
  });

  test("three jobs at once queue one message", async () => {
    const { choose, planMessages, prove, publish, t } = await trip();
    await prove();
    await choose(true);
    const planId = await publish();
    await Promise.all(
      [1, 2, 3].map(() => t.mutation(internal.customerTripReminders.announcePlan, { planId }))
    );
    await pass(t, HOURS_6 + 5000);
    expect(planMessages()).toHaveLength(1);
  });
});

describe("what is left of a number", () => {
  const kept = (t: Harness) =>
    t.run(async (ctx) => ({
      consents: (await ctx.db.query("customerPhoneConsents").collect()).length,
      phones: (await ctx.db.query("customerPhoneContacts").collect()).map(({ phone }) => phone),
      reminders: (await ctx.db.query("customerTripReminders").collect()).length,
      verified: (await ctx.db.query("customerVerifiedPhones").collect()).length,
    }));
  const NOTHING = { consents: 0, phones: [], reminders: 0, verified: 0 };

  test("deleting the account drops the number, the choices and the waiting message", async () => {
    const set = await waiting();
    await erase(set.t, "asha");
    expect(set.planMessages()).toHaveLength(0);
    expect(await kept(set.t)).toEqual(NOTHING);
  });

  test("it drops every number the account ever proved, with what was agreed on it", async () => {
    const { choose, mine, prove, t } = await trip();
    await prove(PHONE);
    await choose(true);
    await prove(OTHER_PHONE);
    await prove(PHONE);
    await prove(OTHER_PHONE);
    await choose(true);
    expect((await mine()).phone).toBe("•••• 0002");
    vi.advanceTimersByTime(3 * DAY_MS);
    await pass(t, 5000);
    await erase(t, "asha");
    expect(await kept(t)).toEqual(NOTHING);
  });

  test("two accounts on one number: deleting one leaves the other's proof, yes and message", async () => {
    const { choose, mine, offerId, planMessages, prove, publish, t } = await trip();
    // The number is on both profiles as well, which deletion also looks at.
    await t.run(async (ctx) => {
      for (const profile of await ctx.db.query("userProfiles").collect()) {
        await ctx.db.patch("userProfiles", profile._id, { phoneNumber: PHONE });
      }
    });
    for (const key of ["asha", "ravi"] as const) {
      await prove(PHONE, key);
      await choose(true, key);
    }
    await publish();
    await erase(t, "asha");
    expect(await mine("ravi")).toMatchObject({ phone: "•••• 0001", tripsOn: [offerId] });
    expect(planMessages().map(({ parameters }) => parameters.first_name)).toEqual(["Ravi"]);
    expect(await kept(t)).toEqual({ consents: 1, phones: [PHONE], reminders: 1, verified: 1 });
    await erase(t, "ravi");
    expect(await kept(t)).toEqual(NOTHING);
  });

  test("a STOP on a shared number outlives the account that was deleted", async () => {
    const { choose, mine, prove, t } = await trip();
    for (const key of ["asha", "ravi"] as const) {
      await prove(PHONE, key);
      await choose(true, key);
    }
    await stopFromPhone(t);
    await erase(t, "asha");
    expect((await mine("ravi")).tripsOn).toEqual([]);
    const [contact] = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    expect(contact?.stoppedAt).toBeDefined();
  });

  test.each([
    ["a relative without an account", false],
    ["the account holder's own Traveller", true],
  ])("a yes and a STOP of %s on the number, when the account goes", async (_who, isTheirs) => {
    const { choose, jobCardId, prove, t } = await trip();
    await prove();
    await choose(true);
    const relativeId = await addTraveller(t, jobCardId, { fullName: "Relative" });
    await t.run(async (ctx) => {
      const [contact, travellers] = await Promise.all([
        ctx.db.query("customerPhoneContacts").first(),
        ctx.db.query("travellers").collect(),
      ]);
      const holder = travellers.find(({ fullName }) => fullName === "asha");
      if (!(contact && holder)) {
        throw new Error("The trip has no contact or no Asha");
      }
      await ctx.db.insert("customerPhoneConsents", {
        action: "agreed",
        at: NOW,
        channel: "whatsapp",
        contactId: contact._id,
        place: "traveller_form",
        travellerId: isTheirs ? holder._id : relativeId,
        wording: "2026-12-30",
      });
    });
    await stopFromPhone(t);
    await erase(t, "asha");
    const [contact] = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    if (isTheirs) {
      expect(await kept(t)).toEqual(NOTHING);
      return;
    }
    // Their yes and the number's stop, and no trace of the account.
    expect(await kept(t)).toEqual({ consents: 2, phones: [PHONE], reminders: 0, verified: 0 });
    expect(contact).toMatchObject({ agreedAt: NOW, stoppedAt: expect.any(Number) });
  });

  test("a number refused by the day's limit is not kept", async () => {
    const { askCode, t } = await trip();
    for (let n = 0; n < 200; n += 1) {
      const key = `filler-${n}`;
      await t
        .withIdentity({
          issuer: "https://day-plans.test",
          subject: key,
          tokenIdentifier: `https://day-plans.test|${key}`,
        })
        .mutation(api.customerTripReminders.requestCode, { phone: `+9198${10_000_000 + n}` });
    }
    expect(await askCode("+919999900077")).toEqual({ reason: "too_many", status: "refused" });
    expect((await kept(t)).phones).not.toContain("+919999900077");
    vi.advanceTimersByTime(3 * DAY_MS);
    await pass(t, 5000);
    expect(await kept(t)).toEqual(NOTHING);
  });
});

async function erase(t: Harness, key: "asha" | "ravi") {
  t.registerComponent("betterAuth", betterAuthSchema, betterAuthModules);
  await t.run(async (ctx) => {
    await eraseCustomerAccount(ctx, {
      betterAuthUserIds: [],
      entitlements: "revoke",
      identityIds: [`https://day-plans.test|${key}`, key],
      loginEmails: [`${key}@day-plans.test`],
      now: Date.now(),
      tombstone: "deleted-account",
    });
  });
  await pass(t, 5000);
}

async function stopFromPhone(t: Harness) {
  const event = sentContactEvent("opt_out", PHONE, Date.now());
  expect(
    (await t.fetch("/sent/webhook", await sentWebhookRequest(event, { id: "stop" }))).status
  ).toBe(204);
}

/** A plan was just published and its message is queued, but no worker has picked it up yet. */
async function waiting() {
  const set = await trip();
  await set.prove();
  await set.choose(true);
  const planId = await set.publish();
  await set.t.mutation(internal.customerTripReminders.announcePlan, { planId });
  return {
    ...set,
    move: async () => {
      const contactId = await set.t.run((ctx) =>
        ctx.db.insert("customerPhoneContacts", {
          channel: "whatsapp",
          createdAt: NOW,
          phone: OTHER_PHONE,
          updatedAt: NOW,
        })
      );
      const codeId = await set.t.run((ctx) =>
        ctx.db.insert("customerPhoneCodes", {
          authUserId: "https://day-plans.test|asha",
          codeHash: "",
          contactId,
          createdAt: Date.now(),
          expiresAt: Date.now() + 60_000,
          wrongTries: 0,
        })
      );
      const code = await phoneCodeFor(SETTINGS.BETTER_AUTH_SECRET, codeId);
      const codeHash = await phoneCodeHash(SETTINGS.BETTER_AUTH_SECRET, codeId, code);
      await set.t.run((ctx) => ctx.db.patch("customerPhoneCodes", codeId, { codeHash }));
      expect(await set.enter(code)).toMatchObject({ phone: "•••• 0002", status: "verified" });
    },
    revoke: () =>
      set.t.run(async (ctx) => {
        for (const grant of await ctx.db.query("customerJourneyEntitlements").collect()) {
          await ctx.db.patch("customerJourneyEntitlements", grant._id, { revokedAt: Date.now() });
        }
      }),
    stop: () => stopFromPhone(set.t),
  };
}
type Setup = Awaited<ReturnType<typeof waiting>>;

test("a trip staff took away: a waiting reminder is not sent, and no later grant brings the trip back", async () => {
  const { as, choose, outcomes, planMessages, prove, publish, t } = await trip();
  await prove();
  await prove(OTHER_PHONE, "ravi");
  expect([await choose(true), await choose(true, "ravi")]).toEqual([
    { isOn: true },
    { isOn: true },
  ]);
  await publish();
  // The messages wait. Asha's trip is taken away before their turn.
  await setSwitch(t, "enabled", ["crm.customer_trip_access"]);
  const grant = await t.run(async (ctx) =>
    (await ctx.db.query("customerJourneyEntitlements").collect()).find(
      (row) => row.confirmedOfferId && row.authUserId.endsWith("|asha")
    )
  );
  if (!grant) {
    throw new Error("Asha has no trip to take away");
  }
  await as("ops-head").mutation(api.customerTripAccess.takeAway, {
    reason: "Left the company",
    tripId: grant._id,
    wrongPerson: false,
  });
  // A double grant, as an older one or another desk leaves it.
  const { _creationTime, _id, ...copy } = grant;
  await t.run((ctx) => ctx.db.insert("customerJourneyEntitlements", copy));
  await pass(t);
  expect((await outcomes()).sort()).toEqual(["accepted", "no_access"]);
  expect(planMessages()).toHaveLength(1);
  // What the Account lists is what its trip addresses and the Arrival Pack open.
  const listed = async (key: Actor) => {
    const { page } = await as(key).query(api.customerConfirmedTrips.getMyConfirmedTripPackets, {
      paginationOpts: { cursor: null, numItems: 20 },
    });
    return page.length;
  };
  expect([await listed("asha"), await listed("ravi")]).toEqual([0, 1]);
  expect(await choose(false)).toEqual({ isOn: false });
  expect(await choose(true)).toEqual({ isOn: false });
  await publish();
  // Ravi's next message waits for six quiet hours, so by its end Asha's would have left too.
  await pass(t, HOURS_6 + 5000);
  expect(planMessages()).toHaveLength(2);
});
