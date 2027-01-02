import { afterEach, describe, expect, test, vi } from "vitest";
import { endHarness, NOW, passportPage, tripHarness } from "../test-helpers/tripPassportHarness";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import { addTraveller, world } from "./crm/groupWrites.fixture";
import { forgetTravellerPhones } from "./lib/customerPhoneConsent";
import { reachablePhone } from "./lib/customerPhoneOutbox";
import { PHONE_MESSAGE_WORDING as WORDING } from "./lib/phoneMessageWording";
import schema from "./schema";

/**
 * A number that said STOP stays blocked after its traveller is deleted, and nobody can read the number
 * any more (owner, 1 January 2027). Synthetic people and numbers only.
 */
const PHONE = "+919999900001";
const ENDING = "99999 00001".replaceAll(" ", "");
/** The same number as somebody else writes it. */
const SPELLINGS = ["00 91 99999-00001", "+91 (0) 99999 00001", "+91.99999.00001"];
const YES = NOW - 10_000;
const STOP = NOW - 5000;

afterEach(endHarness);

type Db = Awaited<ReturnType<typeof world>>["t"];

const settle = (t: Db) => t.finishAllScheduledFunctions(vi.runAllTimers, 5000);

/** Every table, and the work that is still scheduled, as one text. */
async function everythingStored(t: Db) {
  // SAFETY: the keys of the schema's tables are the table names.
  const tables = Object.keys(schema.tables) as TableNames[];
  const rows = await t.run(async (ctx) => [
    ...(await Promise.all(tables.map((table) => ctx.db.query(table).collect()))).flat(),
    ...(await ctx.db.system.query("_scheduled_functions").collect()),
  ]);
  expect(rows.length).toBeGreaterThan(5);
  return JSON.stringify(rows);
}

const stopsOf = (t: Db) =>
  t.run(async (ctx) =>
    (await ctx.db.query("customerPhoneStops").collect()).map(({ stoppedAt }) => stoppedAt)
  );
const numbersOf = (t: Db) =>
  t.run(async (ctx) =>
    (await ctx.db.query("customerPhoneContacts").collect()).map(({ phone }) => phone)
  );

async function switchOn(t: Db) {
  await t.run(async (ctx) => {
    const control = { reason: "Synthetic", revision: 1, updatedAt: NOW, updatedBy: "synthetic" };
    await ctx.db.insert("operationalControlPlaneState", {
      activatedAt: NOW,
      activatedBy: "synthetic",
      activatedByName: "Synthetic",
      key: "global",
      reason: "Synthetic",
      revision: 1,
    });
    await ctx.db.insert("operationalControlStates", {
      ...control,
      key: "messages.customer_phone",
      state: "enabled",
      updatedByName: "Synthetic",
    });
  });
}

/** A traveller who said yes on the number. */
async function saysYes(t: Db, travellerId: Id<"travellers">, jobCardId: Id<"jobCards">) {
  await t.run((ctx) => ctx.db.patch("travellers", travellerId, { contactNo: PHONE }));
  await t.mutation(internal.customerPhoneContacts.recordAgreement, {
    agreedAt: YES,
    channel: "whatsapp",
    place: "traveller_form",
    travellerId,
    wording: WORDING,
  });
  await t.run((ctx) =>
    ctx.db.insert("customerPhoneMessages", {
      attempts: 0,
      channel: "whatsapp",
      contactId: undefined,
      createdAt: NOW,
      jobCardId,
      nextAttemptAt: NOW,
      status: "queued",
      template: "trip_invite",
      travellerId,
      updatedAt: NOW,
    })
  );
  await t.run(async (ctx) => {
    const contact = await ctx.db.query("customerPhoneContacts").first();
    for (const message of await ctx.db.query("customerPhoneMessages").collect()) {
      await ctx.db.patch("customerPhoneMessages", message._id, { contactId: contact?._id });
    }
  });
}

const stopByReply = (t: Db, at = STOP) =>
  t.mutation(internal.customerPhoneContacts.applyKeyword, {
    at,
    channel: "whatsapp",
    kind: "stopped",
    phone: PHONE,
  });

/** One traveller who said yes and, unless `isStopped` is off, STOP after it. */
async function trip({ isStopped = true } = {}) {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const w = await world("admin", {});
  const { travellerId } = w.mine;
  await switchOn(w.t);
  await saysYes(w.t, travellerId, w.jobCardId);
  if (isStopped) {
    await stopByReply(w.t);
  }
  const standing = (id: Id<"travellers">) =>
    w.actor.query(api.customerPhoneAgreements.getForTraveller, { travellerId: id });
  const record = (id: Id<"travellers">, agreedAt: number) =>
    w.actor.mutation(api.customerPhoneAgreements.recordForTraveller, {
      agreedAt,
      channel: "whatsapp",
      how: "phone_call",
      phone: PHONE,
      travellerId: id,
      wording: WORDING,
    });
  const addAgain = (contactNo = SPELLINGS[0]) =>
    addTraveller(w.t, w.jobCardId, "Somebody New", { contactNo });
  const remove = (id: Id<"travellers">) =>
    w.actor.mutation(api.crm.travellers.remove, { travellerId: id });
  return { ...w, addAgain, record, remove, standing, travellerId };
}

describe("every way to delete a traveller", () => {
  const WAYS = {
    "the Job Card": async ({ actor, jobCardId }) => {
      await actor.mutation(api.crm.jobCards.remove, { jobCardId });
    },
    "the traveller": async ({ remove, travellerId }) => {
      await remove(travellerId);
    },
    "the traveller among several": async ({ actor, mine, travellerId }) => {
      await actor.mutation(api.crm.travellers.removeMany, {
        travellerIds: [mine.withoutVisaId, travellerId],
      });
    },
  } satisfies Record<string, (w: Awaited<ReturnType<typeof trip>>) => Promise<void>>;

  test.each(Object.entries(WAYS))(
    "%s: no number is left anywhere, and the STOP is",
    async (_way, go) => {
      const w = await trip();
      expect(await everythingStored(w.t)).toContain(ENDING);
      await go(w);
      await settle(w.t);
      expect(await everythingStored(w.t)).not.toContain(ENDING);
      expect(await stopsOf(w.t)).toEqual([STOP]);
      const messages = await w.t.run((ctx) => ctx.db.query("customerPhoneMessages").collect());
      expect(messages).toMatchObject([{ failureCode: "contact_deleted", status: "skipped" }]);
      // Nothing but the hash and the time.
      const [row] = await w.t.run((ctx) => ctx.db.query("customerPhoneStops").collect());
      expect(Object.keys(row ?? {}).sort()).toEqual([
        "_creationTime",
        "_id",
        "phoneHash",
        "stoppedAt",
      ]);
      expect(row?.phoneHash).toMatch(/^k1:[0-9a-f]{64}$/);
    }
  );

  test("undoing the passport that made them", async () => {
    const h = await tripHarness();
    const jobCardId = await h.jobCard();
    await h.drop(jobCardId, [
      passportPage({ birth: "1960-03-04", given: "RAM", number: "Z1000001", surname: "SHARMA" }),
    ]);
    const [guest] = await h.all("travellers");
    const { updatedAt } = guest;
    await saysYes(h.t, guest._id, jobCardId);
    await stopByReply(h.t);
    expect((await h.all("travellers"))[0].updatedAt).toBe(updatedAt);
    const [file] = await h.all("tripPassportFiles");
    await h.undo(file._id);
    await h.settle();
    expect(await h.all("travellers")).toEqual([]);
    expect(await everythingStored(h.t)).not.toContain(ENDING);
    expect(await stopsOf(h.t)).toEqual([STOP]);
  });
});

describe("the same number on a new traveller", () => {
  test.each(SPELLINGS)("written %s is stopped until a later yes", async (contactNo) => {
    const { addAgain, record, remove, standing, t, travellerId } = await trip();
    await remove(travellerId);
    await settle(t);
    const again = await addAgain(contactNo);
    expect(await standing(again)).toMatchObject({ state: "stopped" });
    const reach = (phone: string) =>
      t.run(async (ctx) => (await reachablePhone(ctx, phone, () => NOW)).failure);
    expect(await reach(contactNo)).toBe("stopped");
    expect(await reach("+91 99999 00002")).toBe("no_agreement");
    // A yes from before the STOP does not end it, and nothing is written down.
    await expect(record(again, STOP - 2000)).rejects.toThrow("asked to stop");
    expect(await numbersOf(t)).toEqual([]);
    await record(again, STOP + 2000);
    expect(await standing(again)).toMatchObject({ state: "agreed" });
    // The stop moved to the number's contact: one of it, which still holds for everybody else.
    expect(await stopsOf(t)).toEqual([]);
    const other = await addAgain(contactNo);
    expect(await standing(other)).toMatchObject({ state: "stopped" });
  });

  test("keeps the STOP through a second deletion", async () => {
    const { addAgain, record, remove, standing, t, travellerId } = await trip();
    await remove(travellerId);
    const again = await addAgain();
    await record(again, STOP + 2000);
    await remove(again);
    await settle(t);
    expect(await stopsOf(t)).toEqual([STOP]);
    expect(await numbersOf(t)).toEqual([]);
    expect(await standing(await addAgain())).toMatchObject({ state: "stopped" });
  });
});

describe("one STOP is kept", () => {
  test("for two people on the number deleted together, and for a deletion that runs again", async () => {
    const { actor, jobCardId, mine, t, travellerId } = await trip({ isStopped: false });
    await saysYes(t, mine.withoutVisaId, jobCardId);
    await stopByReply(t);
    const both = [travellerId, mine.withoutVisaId];
    const rows = await t.run((ctx) => Promise.all(both.map((id) => ctx.db.get("travellers", id))));
    await actor.mutation(api.crm.travellers.removeMany, { travellerIds: both });
    for (const row of rows) {
      // biome-ignore lint/performance/noAwaitInLoops: one after the other, as a repeated step would.
      await t.run(async (ctx) => row && (await forgetTravellerPhones(ctx, row)));
    }
    expect(await stopsOf(t)).toEqual([STOP]);
    expect(await numbersOf(t)).toEqual([]);
  });

  test("for two people on the number in one Job Card", async () => {
    const { actor, jobCardId, mine, t } = await trip({ isStopped: false });
    await saysYes(t, mine.withoutVisaId, jobCardId);
    await stopByReply(t);
    await actor.mutation(api.crm.jobCards.remove, { jobCardId });
    await settle(t);
    expect(await stopsOf(t)).toEqual([STOP]);
    expect(await everythingStored(t)).not.toContain(ENDING);
  });

  test("when they answer STOP after they were deleted, without the number", async () => {
    const { addAgain, remove, standing, t, travellerId } = await trip({ isStopped: false });
    await remove(travellerId);
    await settle(t);
    expect(await stopsOf(t)).toEqual([]);
    await stopByReply(t, STOP);
    await stopByReply(t, STOP + 1000);
    await stopByReply(t, STOP);
    expect(await stopsOf(t)).toEqual([STOP + 1000]);
    expect(await everythingStored(t)).not.toContain(ENDING);
    expect(await standing(await addAgain())).toMatchObject({ state: "stopped" });
  });
});

describe("what is somebody else's stays", () => {
  test("another traveller's yes on the number", async () => {
    const { jobCardId, mine, remove, standing, t, travellerId } = await trip({ isStopped: false });
    await saysYes(t, mine.withoutVisaId, jobCardId);
    await remove(travellerId);
    await settle(t);
    expect(await standing(mine.withoutVisaId)).toMatchObject({ state: "agreed" });
    const consents = await t.run((ctx) => ctx.db.query("customerPhoneConsents").collect());
    expect(consents.map((row) => row.travellerId)).toEqual([mine.withoutVisaId]);
    expect(await stopsOf(t)).toEqual([]);
  });

  test("the number an account proved, with its STOP", async () => {
    const { remove, t, travellerId } = await trip();
    await t.run(async (ctx) => {
      const contact = await ctx.db.query("customerPhoneContacts").first();
      if (contact) {
        await ctx.db.insert("customerVerifiedPhones", {
          authUserId: "https://accounts.test|asha",
          contactId: contact._id,
          verifiedAt: NOW,
        });
      }
    });
    await remove(travellerId);
    await settle(t);
    const contacts = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    expect(contacts).toMatchObject([{ phone: PHONE, stoppedAt: STOP }]);
    expect(await stopsOf(t)).toEqual([]);
    const proofs = await t.run((ctx) => ctx.db.query("customerVerifiedPhones").collect());
    expect(proofs).toHaveLength(1);
  });
});

describe("a number that a version without kept stops wrote down again", () => {
  async function besideKeptStop(agreedAt: number) {
    const set = await trip();
    await set.remove(set.travellerId);
    await settle(set.t);
    const again = await set.addAgain();
    // What that version does when staff record a yes: a contact that knows nothing of the STOP.
    await set.t.run(async (ctx) => {
      const contactId = await ctx.db.insert("customerPhoneContacts", {
        agreedAt,
        channel: "whatsapp",
        createdAt: NOW,
        phone: PHONE,
        updatedAt: NOW,
      });
      await ctx.db.insert("customerPhoneConsents", {
        action: "agreed",
        at: agreedAt,
        channel: "whatsapp",
        contactId,
        place: "staff_phone_call",
        travellerId: again,
        wording: WORDING,
      });
    });
    return { ...set, again };
  }

  test("is still stopped for a yes from before, and the next write joins the two", async () => {
    const { again, record, standing, t } = await besideKeptStop(STOP - 2000);
    expect(await standing(again)).toMatchObject({ state: "stopped" });
    await record(again, STOP + 2000);
    expect(await stopsOf(t)).toEqual([]);
    const contacts = await t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    expect(contacts).toMatchObject([{ stoppedAt: STOP }]);
  });

  test("is open for a yes from after", async () => {
    const { again, standing } = await besideKeptStop(STOP + 2000);
    expect(await standing(again)).toMatchObject({ state: "agreed" });
  });
});

describe("without the server's key", () => {
  test("a traveller whose number said STOP is not deleted, and nothing is half done", async () => {
    const { remove, t, travellerId } = await trip();
    vi.stubEnv("ENCRYPTION_KEY", "");
    await expect(remove(travellerId)).rejects.toThrow("ENCRYPTION_KEY");
    expect(await t.run((ctx) => ctx.db.get("travellers", travellerId))).not.toBeNull();
    expect(await numbersOf(t)).toEqual([PHONE]);
  });

  test("a Job Card keeps its travellers, and its deletion is shown as failed", async () => {
    const { actor, jobCardId, t, travellerId } = await trip();
    vi.stubEnv("ENCRYPTION_KEY", "");
    await actor.mutation(api.crm.jobCards.remove, { jobCardId });
    await settle(t);
    expect(await t.run((ctx) => ctx.db.get("travellers", travellerId))).not.toBeNull();
    expect(await numbersOf(t)).toEqual([PHONE]);
    const operations = await t.run((ctx) => ctx.db.query("jobCardDeletionOperations").collect());
    expect(operations).toMatchObject([{ status: "failed" }]);
  });

  test("nobody is asked about a STOP that cannot be there", async () => {
    const { remove, standing, t, travellerId } = await trip({ isStopped: false });
    vi.stubEnv("ENCRYPTION_KEY", "");
    expect(await standing(travellerId)).toMatchObject({ state: "agreed" });
    await remove(travellerId);
    expect(await numbersOf(t)).toEqual([]);
  });
});
