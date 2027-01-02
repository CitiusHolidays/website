import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id, TableNames } from "./_generated/dataModel";
import schema from "./schema";
import { modules } from "./test.setup";

/**
 * Deleting a large trip whose people agreed to phone messages, under the live limits of one call: on a
 * number each, and with one number for all. Synthetic people and numbers only.
 */
const ISSUER = "https://large-trip.test";
const NOW = Date.parse("2026-12-22T06:00:00Z");
const PEOPLE = 608;
const PAGE = 32;
const STOP = NOW - 1000;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const ownNumber = (index: number) => `+9199999${String(index).padStart(5, "0")}`;
const oneNumber = () => ownNumber(1);
const stamps = { createdAt: NOW, createdBy: "someone", updatedAt: NOW };

interface TripOptions {
  hasStopped?: (index: number) => boolean;
  messages?: number;
  people?: number;
  phoneOf: (index: number) => string;
}

async function largeTrip({
  hasStopped = () => false,
  messages = 4,
  people = PEOPLE,
  phoneOf,
}: TripOptions) {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setTimeout"] });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const t = convexTest({ modules, schema, transactionLimits: true });
  const jobCardId = await t.run(async (ctx) => {
    await ctx.db.insert("staffUsers", {
      active: true,
      authUserId: `${ISSUER}|admin`,
      createdAt: NOW,
      email: "admin@example.invalid",
      emailNormalized: "admin@example.invalid",
      name: "Admin",
      roles: ["Admin"],
      updatedAt: NOW,
    });
    return await ctx.db.insert("jobCards", {
      ...stamps,
      clientName: "Acme",
      confirmedPax: people,
      jobCode: "JC-LARGE",
      queryType: "MICE",
      status: "Open",
    });
  });
  const contacts = new Map<string, Id<"customerPhoneContacts">>();
  const ids: Id<"travellers">[] = [];
  for (let from = 0; from < people; from += 100) {
    await t.run(async (ctx) => {
      for (let index = from; index < Math.min(people, from + 100); index += 1) {
        const phone = phoneOf(index);
        const contactId =
          contacts.get(phone) ??
          (await ctx.db.insert("customerPhoneContacts", {
            agreedAt: NOW - 2000,
            channel: "whatsapp",
            createdAt: NOW,
            phone,
            stoppedAt: hasStopped(index) ? STOP : undefined,
            updatedAt: NOW,
          }));
        contacts.set(phone, contactId);
        const travellerId = await ctx.db.insert("travellers", {
          ...stamps,
          callingStatus: "Pending",
          contactNo: phone,
          foodPreference: "Veg",
          fullName: `Traveller ${index}`,
          guestType: "Employee",
          jobCardId,
          paymentType: "Company Paid",
          roomType: "Twin",
          ticketStatus: "Pending Issue",
          visaRequired: false,
          visaStatus: "Not Required",
        });
        ids.push(travellerId);
        const about = { channel: "whatsapp", contactId, jobCardId, travellerId } as const;
        await ctx.db.insert("customerPhoneConsents", {
          ...about,
          action: "agreed",
          at: NOW - 2000 - index,
          place: "traveller_form",
          wording: "1",
        });
        for (let sent = 0; sent < messages; sent += 1) {
          await ctx.db.insert("customerPhoneMessages", {
            ...about,
            attempts: 0,
            createdAt: NOW,
            nextAttemptAt: NOW,
            status: "sent",
            template: "trip_invite",
            updatedAt: NOW,
          });
        }
      }
    });
  }
  const count = async (table: TableNames) =>
    (await t.run((ctx) => ctx.db.query(table).collect())).length;
  const actor = t.withIdentity({
    issuer: ISSUER,
    subject: "admin",
    tokenIdentifier: `${ISSUER}|admin`,
  });
  const startDeletion = async () => {
    const { operationId } = await actor.mutation(api.crm.jobCards.remove, { jobCardId });
    if (!operationId) {
      throw new Error("The deletion did not start");
    }
    return operationId;
  };
  /** One page of it, and the documents that it read. */
  const page = async (operationId: Id<"jobCardDeletionOperations">) =>
    await t.mutation(async (ctx) => {
      const { deleted } = await ctx.runMutation(
        internal.crm.jobCardDeletion.continueJobCardCascade,
        { jobCardId: String(jobCardId), operationId, stage: "travellers" }
      );
      // Counted after the page, so not together with it.
      return { deleted, read: (await ctx.meta.getTransactionMetrics()).documentsRead.used };
    });
  const held = async () => {
    const [agreements, numbers, stops] = await Promise.all([
      count("customerPhoneConsents"),
      count("customerPhoneContacts"),
      count("customerPhoneStops"),
    ]);
    return { agreements, numbers, stops };
  };
  /** Messages keep their row, for the count of what was sent, and lose their number. */
  const messagesWithNumber = async () =>
    (await t.run((ctx) => ctx.db.query("customerPhoneMessages").collect())).filter(
      (row) => row.contactId !== undefined
    ).length;
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers, 5000);
  return { actor, count, held, ids, messagesWithNumber, page, settle, startDeletion, t };
}

const NOTHING_LEFT = { agreements: 0, numbers: 0 };

describe("a Job Card of 608 people who agreed", () => {
  test.each([
    ["a number each", ownNumber, PEOPLE],
    ["one number for all", oneNumber, 1],
  ])(
    "on %s is deleted to the end, with the STOPs kept",
    async (_numbers, phoneOf, stops) => {
      const trip = await largeTrip({ hasStopped: () => true, phoneOf });
      await trip.startDeletion();
      await trip.settle();
      const operation = await trip.t.run((ctx) =>
        ctx.db.query("jobCardDeletionOperations").first()
      );
      expect(operation).toMatchObject({ status: "complete" });
      expect(await trip.count("travellers")).toBe(0);
      expect(await trip.held()).toEqual({ ...NOTHING_LEFT, stops });
      expect(await trip.messagesWithNumber()).toBe(0);
    },
    60_000
  );

  test("reads no more for a page when they share one number", async () => {
    const read = async (phoneOf: TripOptions["phoneOf"]) => {
      const trip = await largeTrip({ phoneOf });
      const first = await trip.page(await trip.startDeletion());
      expect(first.deleted).toBe(PAGE);
      return first.read;
    };
    const [each, shared] = [await read(ownNumber), await read(oneNumber)];
    expect(shared).toBeLessThanOrEqual(each);
  }, 60_000);
});

describe("people with very many messages of their own", () => {
  test("fill a page with fewer of them, and all go in the end", async () => {
    const trip = await largeTrip({ messages: 700, people: 8, phoneOf: oneNumber });
    const operationId = await trip.startDeletion();
    expect(await trip.page(operationId)).toMatchObject({ deleted: 4 });
    await trip.settle();
    expect(await trip.count("travellers")).toBe(0);
    expect(await trip.held()).toEqual({ ...NOTHING_LEFT, stops: 0 });
    expect(await trip.messagesWithNumber()).toBe(0);
  }, 60_000);
});

describe("some of 608 on one number", () => {
  test("leave nothing of theirs, wherever they stand in the list", async () => {
    const trip = await largeTrip({ phoneOf: oneNumber });
    // The last of them agreed first, so the list of the number has them at its very end.
    const gone = new Set([trip.ids[549], ...trip.ids.slice(-31)]);
    await trip.actor.mutation(api.crm.travellers.removeMany, { travellerIds: [...gone] });
    const rows = await trip.t.run(async (ctx) => [
      ...(await ctx.db.query("customerPhoneConsents").collect()),
      ...(await ctx.db.query("customerPhoneMessages").collect()).filter((row) => row.contactId),
    ]);
    expect(rows).toHaveLength((PEOPLE - gone.size) * 5);
    expect(rows.filter(({ travellerId }) => travellerId && gone.has(travellerId))).toEqual([]);
    const [contact] = await trip.t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    expect(contact?.agreedAt).toBe(NOW - 2000);
    // Whoever agreed last leaves too: the number goes by the next one's yes.
    await trip.actor.mutation(api.crm.travellers.remove, { travellerId: trip.ids[0] });
    const [after] = await trip.t.run((ctx) => ctx.db.query("customerPhoneContacts").collect());
    expect(after?.agreedAt).toBe(NOW - 2001);
  }, 60_000);

  test("the last one takes more rows of the number along than one call clears", async () => {
    const trip = await largeTrip({ people: 1, phoneOf: oneNumber });
    await trip.t.run(async (ctx) => {
      const contact = await ctx.db.query("customerPhoneContacts").first();
      if (contact) {
        for (let index = 0; index < 620; index += 1) {
          await ctx.db.insert("customerPhoneConsents", {
            action: "stopped",
            at: NOW - 5000 - index,
            channel: "any",
            contactId: contact._id,
            place: "phone_reply",
            wording: "keyword",
          });
        }
      }
    });
    await trip.actor.mutation(api.crm.travellers.remove, { travellerId: trip.ids[0] });
    await trip.settle();
    expect(await trip.held()).toEqual({ ...NOTHING_LEFT, stops: 0 });
  }, 60_000);
});

describe("without the server's key", () => {
  const SECOND_STOPPED = { hasStopped: (index: number) => index === 1, people: 3 };

  test("a Job Card deletion changes nothing of the people before the first STOP", async () => {
    const trip = await largeTrip({ ...SECOND_STOPPED, phoneOf: ownNumber });
    const operationId = await trip.startDeletion();
    vi.stubEnv("ENCRYPTION_KEY", "");
    const before = await trip.held();
    expect(await trip.page(operationId)).toMatchObject({ deleted: 0 });
    expect(await trip.held()).toEqual(before);
    expect(await trip.messagesWithNumber()).toBe(12);
    expect(await trip.count("travellers")).toBe(3);
    const operation = await trip.t.run((ctx) =>
      ctx.db.get("jobCardDeletionOperations", operationId)
    );
    expect(operation).toMatchObject({ status: "failed" });
  });

  test("deleting several changes nothing either", async () => {
    const trip = await largeTrip({ ...SECOND_STOPPED, phoneOf: ownNumber });
    vi.stubEnv("ENCRYPTION_KEY", "");
    const before = await trip.held();
    await expect(
      trip.actor.mutation(api.crm.travellers.removeMany, { travellerIds: trip.ids })
    ).rejects.toThrow("ENCRYPTION_KEY");
    expect(await trip.held()).toEqual(before);
    expect(await trip.count("travellers")).toBe(3);
  });
});
