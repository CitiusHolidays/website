import rateLimiterTest from "@convex-dev/rate-limiter/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { crossEveryStep, letActionsCross } from "../test-helpers/actionCrossings";
import { type FakeSent, fakeSent, SENT_TEST_SECRET } from "../test-helpers/fakeSent";
import { underEveryFault } from "../test-helpers/faultHarness";
import { api, internal } from "./_generated/api";
import { actor, addTraveller, harness, NOW, seed } from "./crm/appTrip.fixture";
import { modules } from "./test.setup";

/**
 * Every step of sending an invite to a phone, broken once: the person gets it once at most, and staff
 * always read how it ended. Synthetic people only; Sent is pretend. See docs/FAULT_HARNESS.md.
 */
letActionsCross(modules);

const PHONE = "+919999900001";
/** Longer than a worker may be quiet before its message is given up on. */
const GIVEN_UP_AFTER_MS = 15 * 60_000;

let sent: FakeSent;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  for (const [name, value] of Object.entries({
    BETTER_AUTH_SECRET: "auth-secret-for-tests",
    RESEND_API_KEY: "test-only",
    SENT_DM_API_KEY: "sent-key-for-tests",
    SENT_TRIP_INVITE_TEMPLATE: "trip_invite",
    SENT_WEBHOOK_SECRET: SENT_TEST_SECRET,
  })) {
    vi.stubEnv(name, value);
  }
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const reply = await sent.answer(url, init);
    if (!reply) {
      throw new Error(`Nothing else may be asked: ${url}`);
    }
    return reply;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** What reached the phone: Sent delivers a repeated request once, by its key. The stand-in keeps both. */
const delivered = () => new Set(sent.messages.map(({ key }) => key)).size;

/** One guest who agreed to messages, and an invite to them that waits to be sent. */
async function waitingInvite() {
  vi.setSystemTime(NOW);
  sent = fakeSent();
  const t = harness();
  rateLimiterTest.register(t, "rateLimiter");
  const { jobCardId } = await seed(t);
  const travellerId = await addTraveller(t, jobCardId, {
    contactNo: PHONE,
    email: "meera@day-plans.test",
    fullName: "Meera Nair",
    givenName: "Meera",
    surname: "Nair",
  });
  await t.run(async (ctx) => {
    const by = { updatedAt: NOW, updatedBy: "synthetic", updatedByName: "Synthetic" };
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic activation",
      revision: 1,
    });
    await Promise.all(
      (["messages.customer_phone", "email.customer_trip_invite"] as const).map((key) =>
        ctx.db.insert("operationalControlStates", {
          ...by,
          key,
          reason: "Synthetic",
          revision: 1,
          state: "enabled",
        })
      )
    );
  });
  await t.mutation(internal.customerPhoneContacts.recordAgreement, {
    agreedAt: Date.now(),
    channel: "whatsapp",
    place: "traveller_form",
    travellerId,
    wording: "2026-12-30",
  });
  // An agreement and a stop in the same instant count as a stop.
  vi.setSystemTime(Date.now() + 1000);
  await actor(t, "ops-head").mutation(api.customerTripInviteEmails.send, {
    clientSendId: "send-1",
    expectedRecipientCount: 1,
    jobCardId,
    travellerIds: [travellerId],
  });
  const message = async () => {
    const [one, ...more] = await t.run((ctx) => ctx.db.query("customerPhoneMessages").collect());
    if (!one || more.length > 0) {
      throw new Error("One press writes one message");
    }
    return one;
  };
  return { message, t };
}

test("An invite broken at any step reaches a phone once at most, and staff read how it ended", async () => {
  const steps = await underEveryFault({
    check: async ({ message }) => {
      const { status } = await message();
      expect(delivered()).toBeLessThanOrEqual(1);
      // Unclear is what staff read when nobody can know whether it left.
      expect(["accepted", "unclear"]).toContain(status);
      if (status === "accepted") {
        expect(delivered()).toBe(1);
      }
    },
    checkBroken: () => {
      expect(delivered()).toBeLessThanOrEqual(1);
    },
    later: async ({ t }) => {
      vi.advanceTimersByTime(GIVEN_UP_AFTER_MS);
      await t.finishInProgressScheduledFunctions();
    },
    start: waitingInvite,
    work: async ({ message, t }, cross) => {
      const { _id: messageId } = await message();
      await crossEveryStep(cross, async () => {
        await t.action(internal.customerPhoneMessageActions.dispatch, { messageId });
      });
    },
  });
  expect(steps).toEqual([
    "mutation customerPhoneMessages:claim",
    "POST api.sent.dm/v3/messages",
    "mutation customerPhoneMessages:complete",
  ]);
});
